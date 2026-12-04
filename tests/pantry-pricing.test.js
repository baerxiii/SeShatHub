const test = require("node:test");
const assert = require("node:assert/strict");
const {defaults, estimate, unitCost} = require("../pantry-pricing.js");

test("BC estimates include per-package tax and beverage deposits", () => {
    const pop = defaults("12 pack Pepsi");
    assert.equal(pop.tax_class, "gst_pst");
    assert.equal(pop.deposit_containers, 12);
    const result = estimate([
        {...pop, quantity: 2, estimated_unit_price: 8},
        {quantity: 1, estimated_unit_price: 4, tax_class: "exempt", deposit_containers: 0}
    ]);
    assert.deepEqual(result, {subtotal:20, tax:1.92, deposits:2.4, total:24.32, missingPrices:0, unknownTax:0});
});

test("unknown prices and taxes remain explicitly incomplete", () => {
    const result = estimate([
        {quantity:1, estimated_unit_price:null, tax_class:"unknown", deposit_containers:0},
        {quantity:1, estimated_unit_price:5, tax_class:"unknown", deposit_containers:0}
    ]);
    assert.equal(result.missingPrices, 1);
    assert.equal(result.unknownTax, 1);
    assert.equal(result.total, 5);
});

test("soda tax and deposits are suggestions, not guesses about unlabelled containers", () => {
    assert.equal(defaults("popcorn").tax_class, "unknown");
    assert.equal(defaults("cola").deposit_containers, 0);
    assert.equal(defaults("2 bottles of sparkling water").tax_class, "gst");
    assert.equal(defaults("2 bottles of sparkling water").deposit_containers, 2);
});

test("unit comparison respects package size and weight pricing", () => {
    assert.equal(unitCost({estimated_unit_price:8, package_count:12, size_value:355, size_unit:"mL"}), "$0.67/item · $0.19/100mL");
    assert.equal(unitCost({estimated_unit_price:10, unit:"kg", package_count:1}), "$1.00/100g");
    assert.equal(unitCost({estimated_unit_price:null, package_count:12}), "");
});
