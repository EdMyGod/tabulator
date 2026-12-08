import {test, expect} from "@playwright/test";
import {join} from "path";

const dist = join(__dirname, "../../dist");
const excelBundle = process.env.TABULATOR_XLSX_TEST_BUNDLE;

test.beforeEach(async({page}) => {
	await page.setContent('<div id="one" style="width: 350px; height: 190px"></div><div id="two" style="width: 350px; height: 190px"></div>');
	await page.addStyleTag({path:join(dist, "css/tabulator_cubisio.min.css")});
	await page.addScriptTag({path:join(dist, "js/tabulator.js")});
	await page.evaluate(() => {
		window.cubisioFixture = (id, rows, options, lifecycle) => {
			const container = document.getElementById(id);
			const widget = {
				rows,
				getDataset(){ return this.rows; },
				setRefreshCallback(callback){ this.callback = callback; },
				onDestroy(callback){ this.dispose = callback; },
				update(data){ this.rows = data; this.callback(); },
			};
			const mount = Tabulator.cubisioMount(widget, container, options, lifecycle);
			return {container, widget, mount};
		};
	});
});

test("hidden to visible, stable table and local filter, sort and scroll across refresh", async({page}) => {
	await page.evaluate(() => {
		document.getElementById("one").hidden = true;
		window.chartRows = (version) => Array.from({length:120}, (_, id) => ({
			id, name:"Data", value:id + version, keep:id % 2, version,
		}));
		window.one = window.cubisioFixture("one", window.chartRows(1), {
			columns:[
				{title:"Name", field:"name", width:280, headerFilter:"input"},
				{title:"Value", field:"value", width:280},
			],
		}, {columnTitles:(_, data) => ({value:"Value " + data[0].version})});
		window.one.widget.update(window.chartRows(2));
	});
	await expect(page.locator("#one .tabulator")).toHaveCount(0);
	await page.evaluate(async () => {
		window.one.container.hidden = false;
		const table = await window.one.mount.ready;
		table.setSort("value", "desc");
		table.setFilter("keep", "=", 1);
		table.setHeaderFilterValue("name", "Data");
		const holder = table.element.querySelector(".tabulator-tableholder");
		holder.scrollLeft = 120;
		holder.scrollTop = 320;
		window.firstTable = table;
	});
	await expect.poll(() => page.evaluate(() => {
		const holder = window.firstTable.element.querySelector(".tabulator-tableholder");
		return [holder.scrollLeft, holder.scrollTop];
	})).toEqual([120, 320]);
	await page.evaluate(() => {
		window.one.widget.update(window.chartRows(3));
		window.one.widget.update(window.chartRows(4));
	});
	await expect(page.locator('#one [tabulator-field="value"] .tabulator-col-title')).toHaveText("Value 4");
	expect(await page.evaluate(() => {
		const table = window.one.mount.getTable();
		const holder = table.element.querySelector(".tabulator-tableholder");
		return {
			reused:table === window.firstTable,
			scroll:[holder.scrollLeft, holder.scrollTop],
			active:table.getData("active").length,
			firstId:table.getData("active")[0].id,
			headerFilters:table.getHeaderFilters(),
		};
	})).toEqual({
		reused:true, scroll:[120, 320], active:60, firstId:119,
		headerFilters:[{field:"name", type:"like", value:"Data"}],
	});
});

test("tree remembers expanded descendants and selected stable keys, including across reordered rows", async({page}) => {
	await page.evaluate(async () => {
		window.makeTree = (version, includeBranch = true) => [
			{id:"parent", label:"Parent", children:[
				...(includeBranch ? [{id:"branch", label:"Branch", children:[
					{id:"child", label:"Child " + version},
					...(version > 1 ? [{id:"new", label:"New child"}] : []),
				]}] : []),
				{id:"sibling", label:"Sibling"},
			]},
			{id:"other", label:"Other"},
		];

		window.tree = window.cubisioFixture("one", window.makeTree(1), {
			dataTree:true,
			dataTreeChildField:"children",
			dataTreeSelectPropagate:true,
			selectableRows:true,
			columns:[{title:"Label", field:"label"}],
		}, {preserveSelection:true});
		const table = await window.tree.mount.ready;
		const root = table.getRow("parent");
		root.treeExpand();
		const branch = root.getTreeChildren()[0];
		branch.treeExpand();
		branch.select();
		window.oldBranch = branch;
		root.treeCollapse();
		window.tree.widget.update(window.makeTree(2).reverse());
	});
	await expect.poll(() => page.evaluate(() => window.tree.mount.getTable().getData()[0].id)).toBe("other");
	expect(await page.evaluate(() => {
		const table = window.tree.mount.getTable();
		const parent = table.getRow("parent");
		const wasCollapsed = !parent.isTreeExpanded();
		parent.treeExpand();
		const branch = parent.getTreeChildren()[0];
		return {
			wasCollapsed,
			branchExpanded:branch.isTreeExpanded(),
			reused:branch === window.oldBranch,
			selected:table.getSelectedRows().map(row => row.getIndex()).sort(),
		};
	})).toEqual({wasCollapsed:true, branchExpanded:true, reused:false, selected:["branch", "child"]});

	await page.evaluate(() => window.tree.widget.update(window.makeTree(3, false)));
	await expect.poll(() => page.evaluate(() => window.tree.mount.getTable().getSelectedRows().length)).toBe(0);
	await page.evaluate(() => window.tree.widget.update(window.makeTree(4)));
	await expect(page.getByText("Branch", {exact:true})).toBeVisible();
	expect(await page.evaluate(() => {
		const table = window.tree.mount.getTable();
		return [
			table.getRow("parent").getTreeChildren()[0].isTreeExpanded(),
			table.getSelectedRows().length,
		];
	})).toEqual([false, 0]);
});

test("financial totals use the restored selection and existing Excel exporters use current numeric rows", async({page}) => {
	if(excelBundle){
		await page.addScriptTag({path:excelBundle});
	}

	await page.evaluate(async () => {
		const infoKvr = new Set([131, 132, 133]);
		window.moneyRows = (actual) => [
			{id:"a", kvr:111, actual, plan:10},
			{id:"b", kvr:112, actual:9, plan:30},
			{id:"x", kvr:131, actual:1000, plan:1000},
			{id:"y", kvr:132, actual:2000, plan:2000},
			{id:"z", kvr:133, actual:3000, plan:3000},
		];
		window.money = window.cubisioFixture("one", window.moneyRows(5), {
			selectableRows:true,
			recalcOnRowSelection:true,
			columns:[
				{title:"KVR", field:"kvr"},
				Tabulator.cubisioMoneyColumn("Amount for total", "totalActual"),
				Tabulator.cubisioRatioPercentColumn("Ratio", "ratio", "totalActual", "totalPlan"),
			],
			dependencies:{XLSX:window.XLSX || {
				utils:{
					book_new:() => ({Sheets:{}, SheetNames:[]}),
					book_append_sheet:(book, sheet, name) => { book.Sheets[name] = sheet; },
					aoa_to_sheet:rows => ({rows}),
					sheet_add_aoa:(sheet, rows) => { sheet.rows = rows; },
					encode_range:() => "",
				},
				write(book, options){
					window.excelBook = book;
					return options.type === "binary" ? "PK" : new Uint8Array([80, 75]);
				},
			}},
			downloadEncoder(data){ window.excelBytes = [...new Uint8Array(data)]; },
		}, {
			preserveSelection:true,
			transformData: rows => rows.map(row => {
				const include = !infoKvr.has(Number(row.kvr));
				return {...row, totalActual:include ? row.actual : null, totalPlan:include ? row.plan : null};
			}),
		});
		await window.money.mount.ready;
	});
	expect(await page.evaluate(() => {
		const {totalActual, ratio} = window.money.mount.getTable().getCalcResults().bottom;
		return [totalActual, ratio];
	})).toEqual([14, 35]);
	await page.evaluate(() => {
		const table = window.money.mount.getTable();
		table.selectRow("a");
		window.money.widget.update(window.moneyRows(-2));
	});

	await expect.poll(() => page.evaluate(() => {
		const table = window.money.mount.getTable();
		const {totalActual, ratio} = table.getCalcResults().bottom;
		return [table.getSelectedRows().length, totalActual, ratio];
	})).toEqual([1, -2, -20]);
	await page.evaluate(() => {
		const table = window.money.mount.getTable();
		table.downloadExcelMod("cubisio.xlsx", {sheetName:"Current"});
	});
	expect(await page.evaluate(() => {
		if(window.XLSX){
			const wb = window.XLSX.read(window.excelBytes, {type:"array"});
			return [wb.Sheets.Current.B2.v, wb.Sheets.Current.B2.t];
		}
		const cell = window.excelBook.Sheets.Current.rows[1][1];
		return [cell.v, cell.t];
	})).toEqual([-2, "n"]);

	await page.evaluate(() => {
		const table = window.money.mount.getTable();
		table.download("xlsx", "standard.xlsx", {sheetName:"Current"});
	});
	expect(await page.evaluate(() => {
		if(window.XLSX){
			return window.XLSX.read(window.excelBytes, {type:"array"}).Sheets.Current.B2.v;
		}
		return window.excelBook.Sheets.Current.rows[1][1];
	})).toBe(-2);

	await page.evaluate(() => window.money.widget.update(window.moneyRows(8).filter(row => row.id !== "a")));
	await expect.poll(() => page.evaluate(() => {
		const table = window.money.mount.getTable();
		const {totalActual, ratio} = table.getCalcResults().bottom;
		return [table.getDataCount(), table.getSelectedRows().length, totalActual, ratio];
	})).toEqual([4, 0, 9, 30]);
});
