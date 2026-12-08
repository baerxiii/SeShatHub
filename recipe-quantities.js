(function (root) {
    "use strict";
    function lines(recipe, servings = recipe.servings) {
        if (!recipe.ingredient_rows?.length) {
            return String(recipe.ingredients || "").split(/\r?\n/)
                .map(line => line.replace(/^\s*(?:[-*•]|\[.?\])\s*/, "").trim()).filter(Boolean);
        }
        const base = Number(recipe.servings), target = Number(servings);
        if (!(base > 0 && base <= 1000 && target > 0 && target <= 1000)) {
            throw new Error("Set recipe servings and choose a portion count between 0 and 1000.");
        }
        return recipe.ingredient_rows.map(row => {
            const quantity = row.quantity == null ? "" : String(Number((Number(row.quantity) * target / base).toPrecision(8)));
            return [quantity, row.unit, row.name].filter(Boolean).join(" ");
        });
    }
    const api = {lines};
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.recipeQuantities = api;
})(typeof window === "object" ? window : globalThis);
