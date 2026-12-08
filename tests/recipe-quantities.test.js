const test = require("node:test");
const assert = require("node:assert/strict");
const {lines} = require("../recipe-quantities.js");

test("structured ingredients scale while unmeasured ingredients stay unchanged", () => {
    const recipe = {servings: 4, ingredient_rows: [
        {name: "Rice", quantity: 1.5, unit: "cups"},
        {name: "Salt to taste", quantity: null, unit: ""}
    ]};
    assert.deepEqual(lines(recipe, 2), ["0.75 cups Rice", "Salt to taste"]);
    assert.deepEqual(lines(recipe, 8), ["3 cups Rice", "Salt to taste"]);
    assert.throws(() => lines(recipe, 0), /servings/);
    assert.throws(() => lines(recipe, Infinity), /servings/);
});

test("legacy ingredient text remains intact and is not guessed or scaled", () => {
    assert.deepEqual(lines({ingredients: "- 1/2 cup flour\nSalt to taste"}, 8), ["1/2 cup flour", "Salt to taste"]);
});
