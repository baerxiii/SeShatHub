const test = require("node:test");
const assert = require("node:assert/strict");
const {defaults, estimate, depositRate, regionFromAddress, regions, unitCost} = require("../pantry-pricing.js");

test("BC estimates include per-package tax and beverage deposits", () => {
    const pop = defaults("12 pack Pepsi");
    assert.equal(pop.tax_class, "gst_pst");
    assert.equal(pop.deposit_containers, 12);
    const result = estimate([
        {...pop, quantity: 2, estimated_unit_price: 8},
        {quantity: 1, estimated_unit_price: 4, tax_class: "exempt", deposit_containers: 0}
    ], "BC");
    assert.deepEqual(result, {subtotal:20, tax:1.92, deposits:2.4, total:24.32, missingPrices:0, unknownTax:0, unknownDeposits:0});
});

test("unknown prices and taxes remain explicitly incomplete", () => {
    const result = estimate([
        {quantity:1, estimated_unit_price:null, tax_class:"unknown", deposit_containers:0},
        {quantity:1, estimated_unit_price:5, tax_class:"unknown", deposit_containers:0}
    ], "BC");
    assert.equal(result.missingPrices, 1);
    assert.equal(result.unknownTax, 1);
    assert.equal(result.total, 5);
});

test("regional tax changes while uncertain taxes and deposits remain unknown", () => {
    const pop = {name:"Pepsi cans", quantity:1, estimated_unit_price:10, tax_class:"gst_pst", deposit_containers:1, package_type:"can", size_value:355, size_unit:"mL"};
    assert.equal(estimate([pop], "ON").total, 11.30);
    assert.equal(estimate([pop], "NS").total, 11.50);
    assert.equal(estimate([pop], "AB").total, 10.60);
    assert.equal(estimate([pop], "BC").total, 11.30);
    assert.equal(estimate([pop], "NU").unknownDeposits, 1);
    assert.equal(estimate([{...pop, tax_class:"gst"}], "ON").unknownTax, 1);
    assert.equal(estimate([pop], "").unknownTax, 1);
    assert.equal(estimate([pop], "").unknownDeposits, 1);
    assert.equal(estimate([pop], "NU", {"pepsi cans":0.25}).deposits, 0.25);
    assert.equal(depositRate("AB", {...pop, size_value:2, size_unit:"L"}), 0.25);
    assert.equal(depositRate("AB", {...pop, size_value:1000, size_unit:"mL"}), 0.10);
    assert.equal(depositRate("SK", {...pop, size_value:1000, size_unit:"mL"}), 0.25);
    assert.equal(depositRate("AB", {...pop, size_value:null}), null);
    assert.equal(depositRate("QC", {...pop, size_value:99, size_unit:"mL"}), null);
    assert.equal(depositRate("QC", {...pop, size_value:100, size_unit:"mL"}), 0.10);
    assert.equal(depositRate("NS", {...pop, size_value:5, size_unit:"L"}), null);
    assert.equal(depositRate("NL", pop), 0.08);
    assert.equal(estimate([pop], "NU", {"pepsi cans":0}).deposits, 0);
    assert.equal(estimate([pop], "NU", {"pepsi cans":0}).unknownDeposits, 0);
});

test("location mapping only accepts known Canadian provinces and territories", () => {
    assert.equal(Object.keys(regions).length, 13);
    assert.equal(regionFromAddress({country_code:"ca", "ISO3166-2-lvl4":"CA-BC"}), "BC");
    assert.equal(regionFromAddress({country_code:"ca", state:"Québec"}), "QC");
    assert.equal(regionFromAddress({country_code:"us", state:"Ontario"}), null);
    assert.equal(regionFromAddress({country_code:"ca", state:"Unknown"}), null);
});

test("soda tax and deposits are suggestions, not guesses about unlabelled containers", () => {
    assert.equal(defaults("popcorn").tax_class, "unknown");
    assert.equal(defaults("cola").deposit_containers, 0);
    assert.equal(defaults("2 bottles of sparkling water").tax_class, "gst");
    assert.equal(defaults("2 bottles of sparkling water").deposit_containers, 2);
    assert.equal(defaults("soda water").tax_class, "gst");
    assert.equal(defaults("baking soda").tax_class, "unknown");
});

test("basic grocery suggestions are conservative about ambiguous names", () => {
    for (const name of ["Rice", "Milk", "Eggs", "Garlic Powder", "Onion Powder", "Italian Seasoning"]) {
        assert.equal(defaults(name).tax_class, "exempt", name);
    }
    for (const name of ["rice crackers", "milkshake", "drink squirts", "chocolate", "salted nuts"]) {
        assert.equal(defaults(name).tax_class, "unknown", name);
    }
});

test("unit comparison respects package size and weight pricing", () => {
    assert.equal(unitCost({estimated_unit_price:8, package_count:12, size_value:355, size_unit:"mL"}), "$0.67/item · $0.19/100mL");
    assert.equal(unitCost({estimated_unit_price:10, unit:"kg", package_count:1}), "$1.00/100g");
    assert.equal(unitCost({estimated_unit_price:null, package_count:12}), "");
});
