(function (root) {
    "use strict";
    const regions = {
        AB: {name:"Alberta", taxes:[0.05]},
        BC: {name:"British Columbia", taxes:[0.05, 0.07], liquor:[0.05, 0.10]},
        MB: {name:"Manitoba", taxes:[0.05, 0.07]},
        NB: {name:"New Brunswick", taxes:[0.15], hst:true},
        NL: {name:"Newfoundland and Labrador", taxes:[0.15], hst:true},
        NS: {name:"Nova Scotia", taxes:[0.14], hst:true},
        NT: {name:"Northwest Territories", taxes:[0.05]},
        NU: {name:"Nunavut", taxes:[0.05]},
        ON: {name:"Ontario", taxes:[0.13], hst:true},
        PE: {name:"Prince Edward Island", taxes:[0.15], hst:true},
        QC: {name:"Quebec", taxes:[0.05, 0.09975]},
        SK: {name:"Saskatchewan", taxes:[0.05, 0.06]},
        YT: {name:"Yukon", taxes:[0.05]}
    };
    const round = value => Math.round((value + Number.EPSILON) * 100) / 100;

    function defaults(name) {
        const text = name.trim().toLowerCase().replace(/\s+/g, " ");
        const soda = !/\b(baking soda|soda water|soda crackers|popcorn)\b/.test(text) && /\b(pop|soda|cola|coke|pepsi|sprite|ginger ale|root beer)\b/.test(text);
        const sparkling = /\b(sparkling water|soda water)\b/.test(text);
        const staple = /^(milk|eggs?|bread|rice|flour|sugar|butter|cheese|oats|pasta|beans|lentils|apples?|bananas?|carrots?|onions?|potatoes|potato|tomatoes|tomato|garlic|salt|pepper|garlic powder|onion powder|italian seasoning)$/.test(text);
        const pack = text.match(/\b(\d+)\s*[- ]?(?:pack|pk|cans?|bottles?)\b|\b(?:case|pack|carton)\s+of\s+(\d+)\b/);
        const count = pack ? Number(pack[1] || pack[2]) : 1;
        const container = /\b(cans?|bottles?)\b/.test(text);
        return {
            tax_class: soda ? "gst_pst" : sparkling ? "gst" : staple ? "exempt" : "unknown",
            package_type: pack ? "pack" : container ? (/\bcans?\b/.test(text) ? "can" : "bottle") : "each",
            package_count: pack ? count : 1,
            deposit_containers: (soda || sparkling) && (pack || container) ? count : 0
        };
    }

    function regionFromAddress(address) {
        if (!address || String(address.country_code || "").toLowerCase() !== "ca") return null;
        const code = String(address["ISO3166-2-lvl4"] || "").toUpperCase().replace(/^CA-/, "");
        if (regions[code]) return code;
        const names = {"québec":"QC", "québec / quebec":"QC", "terre-neuve-et-labrador":"NL",
            "nouveau-brunswick":"NB", "nouvelle-écosse":"NS", "île-du-prince-édouard":"PE",
            "colombie-britannique":"BC", "territoires du nord-ouest":"NT"};
        const name = String(address.state || address.province || address.territory || "").toLowerCase().trim();
        return names[name] || Object.keys(regions).find(key => regions[key].name.toLowerCase() === name) || null;
    }

    function depositRate(region, item, override) {
        if (override !== null && override !== undefined && override !== "") {
            const rate = Number(override);
            return Number.isFinite(rate) && rate >= 0 ? rate : null;
        }
        if (!region || !regions[region]) return null;
        const isSoda = /\b(pop|soda|cola|coke|pepsi|sprite|ginger ale|root beer|sparkling water|soda water)\b/i.test(item.name || "");
        const size = Number(item.size_value);
        const unit = String(item.size_unit || "").toLowerCase();
        const ml = size > 0 && unit === "ml" ? size : size > 0 && unit === "l" ? size * 1000 : null;
        const isCan = item.package_type === "can" || /\bcans?\b/i.test(item.name || "");
        if (region === "BC") return 0.10;
        if (region === "AB") return ml === null ? null : ml <= 1000 ? 0.10 : 0.25;
        if (region === "ON" && isSoda) return 0;
        if (region === "NB" && isSoda) return 0.10;
        if (region === "PE" && isSoda) return 0.10;
        if (region === "NS" && isSoda && ml !== null && ml < 5000) return 0.10;
        if (region === "SK" && isSoda && isCan && ml !== null) return ml < 1000 ? 0.10 : 0.25;
        if (region === "QC" && isSoda && isCan && ml !== null && ml >= 100 && ml <= 2000) return 0.10;
        if (region === "NL" && isSoda && isCan) return 0.08;
        return null;
    }

    function estimate(items, region, overrides = {}) {
        let subtotal = 0, tax = 0, deposits = 0, missingPrices = 0, unknownTax = 0, unknownDeposits = 0;
        const rules = regions[region];
        for (const item of items) {
            const quantity = Number(item.quantity);
            const hasPrice = item.estimated_unit_price !== null && item.estimated_unit_price !== undefined && item.estimated_unit_price !== "";
            const price = hasPrice ? Number(item.estimated_unit_price) : null;
            if (!Number.isFinite(quantity) || quantity <= 0) continue;
            if (price === null || !Number.isFinite(price)) missingPrices++;
            else {
                const line = round(price * quantity);
                subtotal += line;
                let rates = null;
                if (rules && item.tax_class === "exempt") rates = [];
                else if (rules && item.tax_class === "gst_pst") rates = rules.taxes;
                else if (rules && item.tax_class === "gst" && !rules.hst) rates = [0.05];
                else if (rules && item.tax_class === "gst_liquor") rates = rules.liquor || null;
                if (rates) rates.forEach(rate => { tax += round(line * rate); });
                else unknownTax++;
            }
            if (Number(item.deposit_containers || 0) > 0) {
                const key = String(item.name || "").trim().toLowerCase();
                const rate = depositRate(region, item, overrides[key]);
                if (rate === null) unknownDeposits++;
                else deposits += round(quantity * Number(item.deposit_containers) * rate);
            }
        }
        return {subtotal: round(subtotal), tax: round(tax), deposits: round(deposits),
            total: round(subtotal + tax + deposits), missingPrices, unknownTax, unknownDeposits};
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
    const api = {regions, regionFromAddress, defaults, estimate, depositRate, unitCost};
    if (typeof module !== "undefined" && module.exports) module.exports = api;
    else root.pantryPricing = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
