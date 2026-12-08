const mounts = new WeakMap();
const cancelled = Symbol("cancelled");

function callbacks(slot){
	// Cubisio may retain these functions after a style redraw or capture one
	// before fetching. Clearing the slot releases the mount without a setter call.
	return {
		refresh: () => { slot.mount?.refresh(); },
		destroy: () => { slot.mount?.destroy(); },
	};
}

function isKey(key){
	return typeof key === "string" || Number.isFinite(key);
}

function visitRows(rows, visit, descend){
	const stack = rows.slice().reverse();
	while(stack.length){
		const row = stack.pop();
		visit(row);
		const children = descend(row);
		for(let i = children.length - 1; i >= 0; i--){
			stack.push(children[i]);
		}
	}
}

// A superseded user transform may ignore its signal or never settle. The
// scheduler still advances, and a late rejection already has a handler.
function untilAborted(result, signal){
	if(signal.aborted){
		Promise.resolve(result).catch(() => {});
		return Promise.resolve(cancelled);
	}

	return new Promise((resolve, reject) => {
		const abort = () => resolve(cancelled);
		signal.addEventListener("abort", abort, {once:true});
		Promise.resolve(result).then(resolve, reject).finally(() => {
			signal.removeEventListener("abort", abort);
		});
	});
}

class CubisioLifecycle{
	constructor(Table, widget, container, tableOptions, options){
		this.Table = Table;
		this.widget = widget;
		this.container = container;
		this.tableOptions = {height:"100%", ...tableOptions, data:[]};
		this.options = options;
		this.expanded = new Map();
		this.revision = 0;
		this.slot = {mount:this};
		this.tableBuilt = () => {
			this.built = true;
			this.schedule();
		};

		const ready = new Promise((resolve) => { this.resolveReady = resolve; });
		this.controller = {
			ready,
			getTable: () => this.loaded ? this.table : undefined,
			refresh: () => this.refresh(),
			destroy: () => this.destroy(),
		};

		if(tableOptions.dataTree){
			const initial = tableOptions.dataTreeStartExpanded;
			const mount = this;
			this.tableOptions.dataTreeStartExpanded = function(row, level){
				const key = row.getIndex();
				if(mount.expanded.has(key)){
					return mount.expanded.get(key);
				}

				if(typeof initial === "function"){
					return initial.call(this, row, level);
				}

				return Array.isArray(initial) ? initial[level] : !!initial;
			};
		}
	}

	start(){
		try{
			const {refresh, destroy} = callbacks(this.slot);
			const View = this.container.ownerDocument.defaultView;
			this.observer = new View.ResizeObserver(() => this.schedule());
			this.observer.observe(this.container);
			this.widget.onDestroy(destroy);
			if(!this.destroyed){
				this.widget.setRefreshCallback(refresh);
				this.refresh();
			}
		}catch(error){
			this.report(error, "mount");
			this.destroy();
		}
	}

	report(error, phase, revision = this.revision){
		try{
			const handler = this.options?.onError || console.error;
			Promise.resolve(handler(error, {phase, revision})).catch(console.error);
		}catch(handlerError){
			console.error(handlerError);
		}
	}

	refresh(){
		if(this.destroyed){
			return;
		}

		const revision = ++this.revision;
		this.pending = undefined;
		this.preparing?.abort();

		try{
			const widget = this.widget;
			const dataset = widget.getDataset();
			const context = this.options?.readContext?.(widget);
			if(dataset !== undefined && !Array.isArray(dataset)){
				throw new TypeError("Cubisio getDataset() must return an array or undefined");
			}
			if(!this.destroyed && revision === this.revision){
				this.pending = {rows:dataset ?? [], context, revision, widget};
				this.schedule();
			}
		}catch(error){
			if(!this.destroyed && revision === this.revision){
				this.report(error, "read", revision);
			}
		}
	}

	schedule(){
		if(this.destroyed || this.running || !this.pending){
			return;
		}

		this.running = true;
		queueMicrotask(() => { this.flush(); });
	}

	canRender(){
		const container = this.container;
		return container?.isConnected && container.clientWidth > 0 && container.clientHeight > 0;
	}

	build(){
		// Isolate each generation so delayed teardown cannot clear a remount.
		this.host = this.container.ownerDocument.createElement("div");
		this.host.className = "tabulator-cubisio-mount";
		this.host.style.width = "100%";
		this.container.appendChild(this.host);
		this.table = new this.Table(this.host, this.tableOptions);
		this.table.on("tableBuilt", this.tableBuilt);
		this.table.on("tableDestroyed", this.controller.destroy);
	}

	async flush(){
		try{
			while(!this.destroyed && this.pending && this.canRender()){
				if(!this.table){
					this.build();
				}
				if(!this.built){
					return;
				}

				const request = this.pending;
				this.pending = undefined;
				await this.apply(request);
			}
		}catch(error){
			this.report(error, "mount");
			this.destroy();
		}finally{
			this.running = false;
		}
	}

	async prepare({rows, revision, context, widget}, signal){
		const settings = this.options;
		const info = {revision, context, widget, signal};
		const data = settings.transformData ? await settings.transformData(rows, info) : rows;
		if(signal.aborted){
			return cancelled;
		}
		if(!Array.isArray(data)){
			throw new TypeError("Cubisio transformData() must return an array");
		}
		const titles = settings.columnTitles && await settings.columnTitles(info, data);
		return {data, titles};
	}

	async apply(request){
		const preparation = new AbortController();
		this.preparing = preparation;
		let phase = "transform";

		try{
			const result = await untilAborted(this.prepare(request, preparation.signal), preparation.signal);
			if(result === cancelled || this.destroyed || request.revision !== this.revision){
				return;
			}

			this.preparing = undefined;
			phase = "replaceData";
			const table = this.table;
			const state = this.captureState(table);
			const previousExpansion = this.expanded;
			this.rememberExpansion(result.data, table.options);
			if(table.options.autoColumns && !this.generatedColumns && result.data.length){
				table.columnManager.generateColumnsFromRowData(result.data);
				this.generatedColumns = true;
			}
			let loadFailed = false;
			let loadError;
			const fail = (error) => { loadFailed = true; loadError = error; };
			this.loadErrorListener = fail;
			table.on("dataLoadError", fail);
			try{
				await table.replaceData(result.data);
				if(loadFailed){
					throw loadError;
				}
			}catch(error){
				if(!this.destroyed){
					this.expanded = previousExpansion;
				}
				throw error;
			}finally{
				if(this.loadErrorListener === fail){
					table.off("dataLoadError", fail);
					this.loadErrorListener = undefined;
				}
			}

			if(this.destroyed){
				return;
			}
			this.restoreState(table, state);
			if(!this.destroyed && request.revision === this.revision){
				phase = "titles";
				this.applyTitles(table, result.titles);
				this.loaded = true;
				this.resolveReady(table);
			}
		}catch(error){
			if(!this.destroyed && request.revision === this.revision){
				this.report(error, phase, request.revision);
			}
		}finally{
			if(this.preparing === preparation){
				this.preparing = undefined;
			}
		}
	}

	captureState(table){
		if(table.options.dataTree){
			visitRows(table.getRows(), (row) => {
				const key = row.getIndex();
				if(isKey(key)){
					this.expanded.set(key, row.isTreeExpanded());
				}
			}, (row) => {
				// DataTree creates RowComponents lazily. Previously observed keys
				// already in the map keep their state without expanding this cost.
				const children = row._getSelf().modules.dataTree?.children;
				return Array.isArray(children) ? children.map((child) => child.getComponent()) : [];
			});
		}

		const selected = this.options.preserveSelection && table.getSelectedRows
			? new Set(table.getSelectedRows().map((row) => row.getIndex()).filter(isKey))
			: new Set();
		const {scrollLeft, scrollTop} = table.rowManager.element;
		return {selected, scrollLeft, scrollTop};
	}

	rememberExpansion(data, {dataTree, dataTreeChildField, index}){
		if(!dataTree){
			return;
		}

		const previous = this.expanded;
		this.expanded = new Map();
		visitRows(data, (row) => {
			const key = row[index];
			if(previous.has(key)){
				this.expanded.set(key, previous.get(key));
			}
		}, (row) => {
			const children = row[dataTreeChildField];
			return Array.isArray(children) ? children : children ? [children] : [];
		});
	}

	restoreState(table, {selected, scrollLeft, scrollTop}){
		const selectRow = table.modules.selectRow;
		if(selectRow && table.options.selectableRows !== false){
			const rows = [];
			if(selected.size){
				visitRows(table.getRows(), (row) => {
					if(selected.has(row.getIndex())){
						rows.push(row._getSelf());
					}
				}, (row) => table.options.dataTree ? row.getTreeChildren() : []);
			}
			selectRow.restoreSelection(rows);
		}

		if(!this.destroyed){
			table.rowManager.element.scrollTop = scrollTop;
			table.rowManager.element.scrollLeft = scrollLeft;
		}
	}

	applyTitles(table, titles){
		if(titles){
			for(const [field, title] of Object.entries(titles)){
				const column = table.columnManager.findColumn(field);
				if(column && !column.definition.editableTitle && typeof title === "string"){
					column.setCubisioTitle(title);
				}
			}
		}
	}

	destroy(){
		if(this.destroyed){
			return;
		}

		this.destroyed = true;
		mounts.delete(this.widget);
		this.slot.mount = undefined;
		this.observer?.disconnect();
		this.preparing?.abort();
		this.resolveReady(undefined);

		const table = this.table;
		const loadErrorListener = this.loadErrorListener;
		this.loadErrorListener = undefined;
		this.host?.remove();
		this.table = this.host = this.container = this.widget = this.pending = undefined;
		this.options = this.tableOptions = this.observer = undefined;
		this.expanded.clear();

		if(table){
			// A user hook can call destroy within a Tabulator event. Let the
			// current stack unwind before disposing Tabulator's managers.
			queueMicrotask(() => {
				table.off("tableBuilt", this.tableBuilt);
				table.off("tableDestroyed", this.controller.destroy);
				if(loadErrorListener){
					table.off("dataLoadError", loadErrorListener);
				}
				if(!table.destroyed){
					table.destroy();
				}
			});
		}
	}
}

export default function cubisioMount(Table, widget, container, tableOptions = {}, options = {}){
	if(!widget || ["getDataset", "setRefreshCallback", "onDestroy"].some((method) => typeof widget[method] !== "function")){
		throw new TypeError("cubisioMount requires a Cubisio HTML widget");
	}
	if(!(container instanceof HTMLElement) || container.tagName === "TABLE"){
		throw new TypeError("cubisioMount requires an outer HTML container element");
	}

	const previous = mounts.get(widget);
	if(previous?.container === container){
		return previous.controller;
	}
	previous?.destroy();

	const mount = new CubisioLifecycle(Table, widget, container, tableOptions, options);
	mounts.set(widget, mount);
	mount.start();
	return mount.controller;
}
