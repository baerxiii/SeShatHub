const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "../pantry.html"), "utf8");
const redirect = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function destination(userAgent, supportsDialog) {
    let url = null;
    vm.runInNewContext(redirect, {
        navigator: {userAgent},
        document: {createElement: () => supportsDialog ? {showModal() {}} : {}},
        location: {replace: value => { url = value; }}
    });
    return url;
}

test("Pantry sends older iOS devices to the working legacy view", () => {
    assert.equal(destination("Mozilla/5.0 (iPhone; CPU iPhone OS 12_5 like Mac OS X)", false), "./legacy.html#pantry");
    assert.equal(destination("Mozilla/5.0 (iPad; CPU OS 9_3 like Mac OS X)", false), "./legacy.html#pantry");
    assert.equal(destination("Mozilla/5.0 (iPhone; CPU iPhone OS 15_3 like Mac OS X)", false), "./legacy.html#pantry");
});

test("Pantry leaves supported iOS and non-iOS devices on the modern page", () => {
    assert.equal(destination("Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X)", true), null);
    assert.equal(destination("Mozilla/5.0 (Linux; Android 12)", false), null);
});
