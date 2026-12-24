import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveCollectionPaths } from "../src/raindrop";

void test("resolveCollectionPaths: joins parent links into nested folder paths", () => {
	const paths = resolveCollectionPaths([
		{ id: 2, title: "视频处理", parentId: 1 },
		{ id: 1, title: "办公" },
		{ id: 3, title: "格式转化", parentId: 2 },
		{ id: 4, title: "独立收藏夹" },
	]);

	assert.equal(paths.get(1), "办公");
	assert.equal(paths.get(2), "办公/视频处理");
	assert.equal(paths.get(3), "办公/视频处理/格式转化");
	assert.equal(paths.get(4), "独立收藏夹");
});

void test("resolveCollectionPaths: a missing parent falls back to the collection title", () => {
	const paths = resolveCollectionPaths([{ id: 10, title: "孤儿收藏夹", parentId: 999 }]);
	assert.equal(paths.get(10), "孤儿收藏夹");
});

void test("resolveCollectionPaths: cyclic parent links terminate without recursion errors", () => {
	const paths = resolveCollectionPaths([
		{ id: 1, title: "A", parentId: 2 },
		{ id: 2, title: "B", parentId: 1 },
	]);
	assert.equal(typeof paths.get(1), "string");
	assert.equal(typeof paths.get(2), "string");
	assert.ok((paths.get(1) ?? "").length > 0);
	assert.ok((paths.get(2) ?? "").length > 0);
});
