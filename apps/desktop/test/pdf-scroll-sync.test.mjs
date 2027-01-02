import assert from "node:assert/strict";
import test from "node:test";
import { attachBilingualScrollSync } from "../src/lib/pdfScrollSync.ts";

class Scrollport extends EventTarget {
	scrollTop = 0;
	clientHeight = 100;
	constructor(pages, scrollHeight = 1000) {
		super();
		this.scrollHeight = scrollHeight;
		this.pages = pages;
	}
	querySelectorAll() {
		return this.pages.map(([pageNumber, offsetTop, clientHeight]) => ({
			dataset: { pageNumber: String(pageNumber) },
			offsetTop,
			clientHeight,
		}));
	}
	querySelector() {
		return null;
	}
	emit(event) {
		this.dispatchEvent(new Event(event));
	}
}
test("PDF scroll sync follows page fractions, fallback ratio and the latest active side; disposer cancels pending work", () => {
	let nextId = 0;
	const queued = new Map();
	globalThis.requestAnimationFrame = (fn) => {
		const id = ++nextId;
		queued.set(id, fn);
		return id;
	};
	globalThis.cancelAnimationFrame = (id) => queued.delete(id);
	globalThis.MutationObserver = class {
		observe() {}
		disconnect() {}
	};
	globalThis.ResizeObserver = globalThis.MutationObserver;
	const frame = () => {
		for (const [id, fn] of [...queued]) {
			if (queued.delete(id)) fn();
		}
	};
	const left = new Scrollport(
		[
			[1, 0, 200],
			[2, 200, 200],
			[3, 400, 200],
		],
		1000,
	);
	const right = new Scrollport(
		[
			[1, 0, 300],
			[2, 300, 400],
		],
		1500,
	);
	let enabled = true;
	const dispose = attachBilingualScrollSync(left, right, () => enabled);
	try {
		left.emit("wheel");
		left.scrollTop = 250;
		left.emit("scroll");
		frame();
		assert.equal(right.scrollTop, 400);
		right.emit("scroll");
		assert.equal(queued.size, 0);
		left.emit("wheel");
		left.scrollTop = 450;
		left.emit("scroll");
		frame();
		assert.equal(right.scrollTop, 700);
		// A wheel on the other side before the queued frame supersedes it.
		left.emit("wheel");
		left.scrollTop = 100;
		left.emit("scroll");
		right.emit("wheel");
		right.scrollTop = 500;
		right.emit("scroll");
		frame();
		assert.deepEqual([left.scrollTop, right.scrollTop], [300, 500]);
		right.emit("wheel");
		right.scrollTop = 100;
		right.emit("scroll");
		enabled = false;
		frame();
		assert.equal(left.scrollTop, 300);
		enabled = true;
		right.emit("wheel");
		right.scrollTop = 200;
		right.emit("scroll");
		dispose();
		frame();
		assert.equal(left.scrollTop, 300);
		right.emit("scroll");
		assert.equal(queued.size, 0);
	} finally {
		dispose();
	}
});
