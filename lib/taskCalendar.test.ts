import assert from "node:assert/strict";
import { dueBucketOf, filterTasks, groupByTeacher, monthGrid, teacherColor } from "./taskCalendar";

const today = new Date(2027, 0, 15); // Jan 15 2027 local
assert.equal(dueBucketOf("2027-01-14", today), "overdue");
assert.equal(dueBucketOf("2027-01-15", today), "today");
assert.equal(dueBucketOf("2027-01-16", today), "tomorrow");
assert.equal(dueBucketOf("2027-01-20", today), "week");
assert.equal(dueBucketOf("2027-02-01", today), "later");
assert.equal(dueBucketOf(null, today), "nodate");

const tasks = [
  { id: "1", created_by: "tA", title: "Algebra quiz", class_name: "Math", due_date: "2027-01-15" },
  { id: "2", created_by: "tB", title: "Essay draft", class_name: "English", due_date: "2027-01-16" },
  { id: "3", created_by: "tA", title: "Lab report", class_name: "Science", due_date: null },
];
assert.deepEqual(filterTasks(tasks, { teacherId: "tA", today }).map((t) => t.id), ["1", "3"]);
assert.deepEqual(filterTasks(tasks, { bucket: "tomorrow", today }).map((t) => t.id), ["2"]);
assert.deepEqual(filterTasks(tasks, { query: "essay", today }).map((t) => t.id), ["2"]);
const groups = groupByTeacher(tasks);
assert.equal(groups.length, 2);
assert.equal(groups[0].teacherId, "tA"); // earliest due first
assert.equal(teacherColor("tA"), teacherColor("tA"));

const grid = monthGrid(tasks, 2027, 0);
assert.equal(grid.length, 42);
const jan15 = grid.find((c) => c.date === "2027-01-15");
assert.equal(jan15?.tasks[0]?.id, "1");
assert.ok(grid.every((c) => c.tasks.every((t) => t.due_date?.slice(0, 10) === c.date)));
console.log("taskCalendar.test ok");
