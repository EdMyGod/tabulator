import Tabulator from "../../../src/js/core/TabulatorFull.js";

const turn = () => new Promise(resolve => setTimeout(resolve, 0));
const deferred = () => {
	let resolve, reject;
	const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
	return {promise, resolve, reject};
};

async function eventually(check){
	for(let i = 0; i < 10 && !check(); i++){
		await turn();
	}
	expect(check()).toBeTruthy();
}

function fixture(rows, hidden = false, connect = true){
	const host = document.createElement("div");
	host.hidden = hidden;
	Object.defineProperties(host, {
		clientWidth:{get:() => host.hidden ? 0 : 500},
		clientHeight:{get:() => host.hidden ? 0 : 300},
	});
	if(connect){
		document.body.appendChild(host);
	}
	const widget = {
		rows,
		disposers:[],
		getDataset:jest.fn(function(){ return this.rows; }),
		setRefreshCallback:jest.fn(function(fn){ this.callback = fn; }),
		onDestroy(fn){ this.disposers.push(fn); },
		update(next){
			this.rows = next;
			this.callback();
		},
	};

	return {host, widget};
}

const options = {autoResize:false, columns:[{title:"Value", field:"value"}]};
const originalObserver = window.ResizeObserver;
let observers;
let controllers;

function mount(widget, host, tableOptions = options, lifecycle, Table = Tabulator){
	const controller = Table.cubisioMount(widget, host, tableOptions, lifecycle);
	controllers.push(controller);
	return controller;
}

beforeEach(() => {
	observers = [];
	controllers = [];
	window.ResizeObserver = class {
		constructor(callback){
			this.notify = callback;
			this.disconnect = jest.fn();
			observers.push(this);
		}
		observe(){}
	};
});

afterEach(async () => {
	controllers.forEach(controller => controller.destroy());
	await turn();
	window.ResizeObserver = originalObserver;
	document.body.replaceChildren();
});

test("waits for connection and positive size, then applies the latest pre-build refresh once", async () => {
	const {host, widget} = fixture([{id:1}], true, false);
	const transformData = jest.fn(rows => rows);
	const controller = mount(widget, host, options, {transformData});
	widget.update([{id:2}]);
	host.hidden = false;
	observers[0].notify();
	await turn();
	expect(host.children).toHaveLength(0);
	host.hidden = true;
	document.body.appendChild(host);
	observers[0].notify();
	await turn();
	expect(host.children).toHaveLength(0);
	host.hidden = false;
	observers[0].notify();
	await Promise.resolve(); // Tabulator construction has run. tableBuilt is pending.
	expect(controller.getTable()).toBeUndefined();
	widget.update([{id:3}]);
	widget.update([{id:4}]);

	const table = await controller.ready;
	expect(table.getData()).toEqual([{id:4}]);
	expect(widget.getDataset).toHaveBeenCalledTimes(4);
	expect(transformData).toHaveBeenCalledTimes(1);

	widget.update(undefined);
	await eventually(() => table.getDataCount() === 0);
	widget.update([]);
	await eventually(() => transformData.mock.calls.length === 3);
	expect(table.getData()).toEqual([]);
});

test("ignores superseded async transforms and serializes replacements with the latest pending revision", async () => {
	const {host, widget} = fixture([{id:1}]);
	const staleTransform = deferred();
	const transformData = jest.fn((rows, {signal}) => {
		if(rows[0].id === 2){
			expect(signal.aborted).toBe(false);
			return staleTransform.promise;
		}
		return rows;
	});
	const controller = mount(widget, host, options, {transformData});
	const table = await controller.ready;
	const realReplace = table.replaceData.bind(table);
	const firstReplace = deferred();
	const replace = jest.spyOn(table, "replaceData").mockImplementationOnce(async (rows) => {
		await firstReplace.promise;
		return realReplace(rows);
	});

	widget.update([{id:2}]);
	await eventually(() => transformData.mock.calls.length === 2);
	widget.update([{id:3}]);
	await eventually(() => replace.mock.calls.length === 1);
	widget.update([{id:4}]);
	widget.update([{id:5}]);
	expect(replace.mock.calls).toEqual([[[{id:3}]]]);
	firstReplace.resolve();
	staleTransform.reject(new Error("superseded"));
	await eventually(() => table.getData()[0]?.id === 5);
	expect(replace.mock.calls).toEqual([[[{id:3}]], [[{id:5}]]]);
	expect(transformData.mock.calls[1][1].signal.aborted).toBe(true);
});

test("reports dataset, transform and replacement faults and recovers with fresh context", async () => {
	const {host, widget} = fixture(undefined);
	const onError = jest.fn();
	const transformData = jest.fn((rows, {context}) => {
		if(context === "error"){
			throw new Error("transform");
		}
		return rows.map(row => ({...row, value:context}));
	});
	const controller = mount(widget, host, {
		...options,
		columns:[{title:"Value", field:"value", headerMenu:[{label:"Action"}]}],
	}, {
		onError,
		readContext: current => current.context,
		transformData,
		columnTitles: ({context}) => ({value:context}),
	});
	widget.getDataset.mockImplementationOnce(() => { throw new Error("dataset"); });
	expect(() => widget.callback()).not.toThrow();
	widget.context = "error";
	widget.update([{id:1}]);
	await eventually(() => onError.mock.calls.length === 2);
	expect(controller.getTable()).toBeUndefined();

	widget.context = "<b>Current</b>";
	widget.update([{id:2}]);
	const table = await controller.ready;
	const title = host.querySelector(".tabulator-col-title");
	const menu = title.querySelector(".tabulator-header-popup-button");
	expect(menu).not.toBeNull();
	expect(title.lastChild.textContent).toBe("<b>Current</b>");
	expect(title.querySelector("b")).toBeNull();

	jest.spyOn(table, "replaceData").mockRejectedValueOnce(new Error("replace"));
	widget.update([{id:3}]);
	await eventually(() => onError.mock.calls.length === 3);
	widget.context = "Next";
	widget.update([{id:4}]);
	await eventually(() => table.getData()[0]?.value === "Next" && title.lastChild.textContent === "Next");
	expect(title.querySelector(".tabulator-header-popup-button")).toBe(menu);
	expect(onError.mock.calls.map(([, detail]) => detail.phase)).toEqual(["read", "transform", "replaceData"]);
});

test("destroy during construction cancels tableBuilt and preserves a later callback and remount", async () => {
	const {host, widget} = fixture([{id:1}]);
	const controller = mount(widget, host);
	const oldCallback = widget.callback;
	await Promise.resolve();
	expect(Tabulator.findTable(host.firstChild)).toHaveLength(1);
	const priorTable = Tabulator.findTable(host.firstChild)[0];
	const built = jest.fn();
	priorTable.on("tableBuilt", built);
	const laterCallback = jest.fn();
	widget.setRefreshCallback(laterCallback);

	widget.disposers[0]();
	controller.destroy();
	expect(await controller.ready).toBeUndefined();
	expect(host.childElementCount).toBe(0);
	expect(widget.callback).toBe(laterCallback);
	oldCallback();
	expect(widget.getDataset).toHaveBeenCalledTimes(1);

	const newMount = mount(widget, host);
	expect(mount(widget, host)).toBe(newMount);
	widget.disposers[0]();
	oldCallback();
	const table = await newMount.ready;
	expect(table.getData()).toEqual([{id:1}]);
	expect(built).not.toHaveBeenCalled();
	expect(priorTable.destroyed).toBe(true);
	expect(observers[0].disconnect).toHaveBeenCalledTimes(1);
});

test("a replacement finishing after destroy does not affect a second widget", async () => {
	const first = fixture([{id:1}]);
	const second = fixture([{id:2}]);
	const onError = jest.fn();
	const one = mount(first.widget, first.host, options, {onError});
	const two = mount(second.widget, second.host);
	const [table, other] = await Promise.all([one.ready, two.ready]);
	const replace = deferred();
	const pending = jest.spyOn(table, "replaceData").mockReturnValueOnce(replace.promise);
	first.widget.update([{id:3}]);
	await eventually(() => pending.mock.calls.length === 1);
	first.widget.disposers[0]();
	replace.reject(new Error("late error"));
	second.widget.update([{id:4}]);
	await eventually(() => other.getData()[0]?.id === 4);
	expect(table.destroyed).toBe(true);
	expect(one.getTable()).toBeUndefined();
	expect(onError).not.toHaveBeenCalled();
	expect(two.getTable()).toBe(other);
});

test("generates local autoColumns when the first nonempty dataset arrives", async () => {
	const {host, widget} = fixture([]);
	const controller = mount(widget, host, {autoColumns:true, autoResize:false});
	const table = await controller.ready;
	expect(table.getColumns()).toHaveLength(0);
	widget.update([{id:1, amount:42}]);
	await eventually(() => table.getDataCount() === 1);
	expect(table.getColumns().map(column => column.getField())).toEqual(["id", "amount"]);
	widget.update([{id:2, amount:11, extra:"new field"}]);
	await eventually(() => table.getData()[0]?.id === 2);
	expect(table.getColumns().map(column => column.getField())).toEqual(["id", "amount"]);
});

test("normal Tabulator constructor uses its own data and still fires tableBuilt", async () => {
	const {host} = fixture();
	const table = new Tabulator(host, {...options, data:[{id:1, value:"regular"}]});
	await new Promise(resolve => table.on("tableBuilt", resolve));
	expect(table.getData()).toEqual([{id:1, value:"regular"}]);
	table.destroy();
});
