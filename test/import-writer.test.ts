import { test } from "node:test";
import assert from "node:assert/strict";
import { refileTargetForFlattened } from "../src/import-writer";

void test("refileTargetForFlattened: moves an old flattened leaf folder into its nested path", () => {
	assert.equal(refileTargetForFlattened("视频处理", "办公/视频处理"), "办公/视频处理");
	assert.equal(
		refileTargetForFlattened("格式转化", "办公/视频处理/格式转化"),
		"办公/视频处理/格式转化",
	);
});

void test("refileTargetForFlattened: leaves already-correct, root, or manually organized folders alone", () => {
	assert.equal(refileTargetForFlattened("办公/视频处理", "办公/视频处理"), null);
	// Incoming top-level or blank folder has no parent hierarchy to restore.
	assert.equal(refileTargetForFlattened("办公", "办公"), null);
	assert.equal(refileTargetForFlattened("", "办公/视频处理"), null);
	// Deliberately filed somewhere else than the flattened leaf stays untouched.
	assert.equal(refileTargetForFlattened("我自己的分类", "办公/视频处理"), null);
	assert.equal(refileTargetForFlattened("办公", "办公/视频处理"), null);
	assert.equal(refileTargetForFlattened("", ""), null);
});
