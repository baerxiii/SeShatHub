(function (root) {
    "use strict";
    const taxRates = {exempt: 0, gst: 0.05, gst_pst: 0.12, gst_liquor: 0.15};
    const round = value => Math.round((value + Number.EPSILON) * 100) / 100;

    function defaults(name) {
        const text = name.toLowerCase();
        const soda = /\b(pop|soda|cola|coke|pepsi|sprite|ginger ale|root beer)\b/.test(text);
        const sparkling = /\b(sparkling water|soda water)\b/.test(text);
        const pack = text.match(/\b(\d+)\s*[- ]?(?:pack|pk|cans?|bottles?)\b|\b(?:case|pack|carton)\s+of\s+(\d+)\b/);
        const count = pack ? Number(pack[1] || pack[2]) : 1;
        const container = /\b(cans?|bottles?)\b/.test(text);
        return {
            tax_class: soda ? "gst_pst" : sparkling ? "gst" : "unknown",
            package_type: pack ? "pack" : container ? (/\bcans?\b/.test(text) ? "can" : "bottle") : "each",
            package_count: pack ? count : 1,
            deposit_containers: (soda || sparkling) && (pack || container) ? count : 0
        };
    }

    function estimate(items) {
        let subtotal = 0, tax = 0, deposits = 0, missingPrices = 0, unknownTax = 0;
        for (const item of items) {
            const quantity = Number(item.quantity);
            const hasPrice = item.estimated_unit_price !== null && item.estimated_unit_price !== undefined && item.estimated_unit_price !== "";
            const price = hasPrice ? Number(item.estimated_unit_price) : null;
            if (!Number.isFinite(quantity) || quantity <= 0) continue;
            if (price === null || !Number.isFinite(price)) missingPrices++;
            else {
                const line = round(price * quantity);
                subtotal += line;
                if (Object.prototype.hasOwnProperty.call(taxRates, item.tax_class)) tax += round(line * taxRates[item.tax_class]);
                else unknownTax++;
            }
            deposits += round(quantity * Number(item.deposit_containers || 0) * 0.10);
        }
        return {subtotal: round(subtotal), tax: round(tax), deposits: round(deposits),
            total: round(subtotal + tax + deposits), missingPrices, unknownTax};
    }
    function unitCost(item) {
        if (item.estimated_unit_price === null || item.estimated_unit_price === undefined || item.estimated_unit_price === "") return "";
        const price = Number(item.estimated_unit_price), quantityUnit = String(item.unit || "").toLowerCase();
        if (!Number.isFinite(price) || price < 0) return "";
        const metric = {ml: ["mL", 1], l: ["mL", 1000], g: ["g", 1], kg: ["g", 1000]};
        if (metric[quantityUnit]) {
            const [unit, factor] = metric[quantityUnit];
            return `$${(price * 100 / factor).toFixed(2)}/100${unit}`;
        }
        const count = Number(item.package_count || 1), size = Number(item.size_value);
        const sizeUnit = String(item.size_unit || "").toLowerCase();
        const parts = [];
        if (count > 1) parts.push(`$${(price / count).toFixed(2)}/item`);
        if (count > 0 && size > 0 && metric[sizeUnit]) {
            const [unit, factor] = metric[sizeUnit];
            parts.push(`$${(price * 100 / (count * size * factor)).toFixed(2)}/100${unit}`);
        }
        return parts.join(" · ");
    }
    const api = {defaults, estimate, unitCost};
    if (typeof module !== "undefined" && module.exports) module.exports = api;
    else root.pantryPricing = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
