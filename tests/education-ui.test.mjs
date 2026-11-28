import test from "node:test";
import assert from "node:assert/strict";
import { filterCourses, isNewCourse } from "../src/domain.js";
const cs = [{ title: "رياضيات", subject: "رياضيات", teacher: { display_name: "أ. علي" }, created_at: new Date().toISOString() }, { title: "English", subject: "لغة", created_at: "2020-01-01T00:00:00Z" }];
test("course filter and NEW badge", () => {
  assert.equal(filterCourses(cs, { subject: "لغة" }).length, 1);
  assert.equal(filterCourses(cs, { q: "علي" }).length, 1);
  assert.equal(isNewCourse(cs[0]), true);
  assert.equal(isNewCourse(cs[1]), false);
  assert.equal(isNewCourse({}), false);
});
import { coursePriceLabel } from "../src/domain.js";
test("empty course price is by agreement, never free; only explicit 0 is free", () => {
  assert.equal(coursePriceLabel(null), "السعر يتحدد بالاتفاق");
  assert.equal(coursePriceLabel(undefined), "السعر يتحدد بالاتفاق");
  assert.equal(coursePriceLabel(""), "السعر يتحدد بالاتفاق");
  assert.equal(coursePriceLabel(0), "مجانية");
  assert.match(coursePriceLabel(400), /400|٤٠٠/);
});
