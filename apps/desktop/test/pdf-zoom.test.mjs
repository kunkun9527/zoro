import assert from "node:assert/strict";
import test from "node:test";
import { attachPdfZoom } from "../src/components/reader/pdf-viewer/pdfZoom.ts";

test("rapid PDF wheel zoom and teardown own every delayed page-tracking reset", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	let rafId = 0;
	const frames = new Map();
	globalThis.requestAnimationFrame = (fn) => {
		const id = ++rafId;
		frames.set(id, fn);
		return id;
	};
	globalThis.cancelAnimationFrame = (id) => frames.delete(id);
	const frame = () => {
		for (const [id, fn] of [...frames]) if (frames.delete(id)) fn();
	};
	const viewer = {
		style: {},
		classList: { add() {}, remove() {} },
		querySelectorAll: () => [],
	};
	const viewport = {
		isConnected: true,
		clientWidth: 500,
		clientHeight: 400,
		scrollTop: 20,
		scrollLeft: 0,
		getBoundingClientRect: () => ({ left: 0, top: 0 }),
	};
	const container = new EventTarget();
	container.querySelector = (selector) =>
		selector === ".pdfViewer" ? viewer : viewport;
	const jsViewer = { currentScale: 1 };
	const zooming = { current: false };
	const base = { current: 0 };
	let level = 1;
	let subscriber = () => {};
	const update = (newLevel) => {
		const old = level;
		level = newLevel;
		subscriber({ zoomLevel: level }, { zoomLevel: old });
	};
	const store = {
		getState: () => ({ zoomLevel: level, setZoomLevel: update }),
		subscribe: (fn) => {
			subscriber = fn;
			return () => {
				subscriber = () => {};
			};
		},
	};
	const dispose = attachPdfZoom(
		container,
		{ current: { viewer: jsViewer } },
		base,
		zooming,
		false,
		store,
	);
	const wheel = () => {
		const e = new Event("wheel", { cancelable: true });
		Object.assign(e, {
			ctrlKey: true,
			metaKey: false,
			clientX: 50,
			clientY: 60,
			deltaY: -5,
		});
		container.dispatchEvent(e);
		assert.equal(e.defaultPrevented, true);
	};
	try {
		update(1.25);
		assert.equal(jsViewer.currentScale, 1.25);
		viewport.clientWidth = 0;
		update(2);
		assert.equal(jsViewer.currentScale, 1.25);
		viewport.clientWidth = 500;
		update(1.25);
		for (const [name, data] of [
			["gesturestart", {}],
			["gesturechange", { scale: 1.1, clientX: 10, clientY: 20 }],
			["gesturechange", { scale: 1.05 }],
			["gestureend", {}],
		]) {
			const event = new Event(name, { cancelable: true });
			Object.assign(event, data);
			container.dispatchEvent(event);
			assert.equal(event.defaultPrevented, true);
		}
		assert.ok(jsViewer.currentScale > 1.25);
		frame();
		frame();
		frame();
		t.mock.timers.tick(300);
		wheel();
		assert.equal(zooming.current, true);
		t.mock.timers.tick(100);
		frame();
		frame();
		frame();
		t.mock.timers.tick(200);
		wheel();
		assert.equal(zooming.current, true);
		t.mock.timers.tick(100);
		assert.equal(
			zooming.current,
			true,
			"old gesture must not turn off tracking suppression in new gesture",
		);
		dispose();
		assert.equal(viewer.style.transform, "");
		assert.equal(zooming.current, false);
		t.mock.timers.tick(1000);
		frame();
		assert.equal(frames.size, 0);
	} finally {
		dispose();
	}
});

test("zoom geometry preserves a pointer's page fraction across fixed inter-page gaps", async () => {
	const { findZoomAnchor, restoreZoomAnchor } = await import(
		"../src/components/reader/pdf-viewer/pdfZoomGeometry.ts"
	);
	const first = {
		offsetTop: 0,
		offsetLeft: 20,
		offsetWidth: 200,
		offsetHeight: 300,
	};
	const second = {
		offsetTop: 310,
		offsetLeft: 20,
		offsetWidth: 200,
		offsetHeight: 300,
	};
	const anchor = findZoomAnchor([first, second], 120, 460);
	assert.equal(anchor.page, second);
	assert.equal(anchor.fractionX, 0.5);
	assert.equal(anchor.fractionY, 0.5);
	// Zoom 2x; gap stays 10, not 20.
	Object.assign(second, {
		offsetTop: 610,
		offsetLeft: 10,
		offsetWidth: 400,
		offsetHeight: 600,
	});
	assert.deepEqual(restoreZoomAnchor(anchor, 100, 50), {
		scrollTop: 860,
		scrollLeft: 110,
	});
	assert.equal(findZoomAnchor([first, second], 0, 9999), null);
});

test("a retained hidden PDF tab never runs queued scale work until layout returns", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const { hasViewerLayout, scheduleVisibleScale } = await import(
		"../src/components/reader/pdf-viewer/visibleScaleScheduler.ts"
	);
	const container = { isConnected: true, clientWidth: 500, clientHeight: 400 };
	let writes = 0;
	const schedule = scheduleVisibleScale(
		() => hasViewerLayout(container),
		() => {
			writes++;
		},
	);
	schedule();
	container.clientWidth = 0;
	t.mock.timers.tick(500);
	assert.equal(writes, 0);
	container.clientWidth = 500;
	schedule();
	schedule();
	t.mock.timers.tick(500);
	assert.equal(writes, 1);
	schedule();
	schedule.cancel();
	t.mock.timers.tick(500);
	assert.equal(writes, 1);
	assert.equal(hasViewerLayout(null), false);
});
