import assert from "node:assert";
import { sanitizeGuide } from "./guideQuality";
import { pickFinalTestQuestions, countAutoGradeableQuestions } from "./finalTest";
const mc=(n:number)=>({question:`Scenario data problem ${n}: calculate and explain step by step?`,options:["A","B","C","D"],correctAnswer:`Answer ${n}`,explanation:`Step 1 reasoning ${n}. Step 2 conclusion.`});
const legacy:any={guideTitle:"Cells Study Guide",modules:[{title:"M1",practice:[{conceptTitle:"Cells",problems:Array.from({length:11},(_,i)=>mc(i+1))}],
 checkpoint:{questions:[]},quiz:{questions:[mc(101)]},
 concepts:Array.from({length:5},(_,i)=>({title:`C${i}`,formulaOrDefinition:"def ".repeat(10),workedExample:{problem:`Lab data worked problem ${i}: compute?`,answer:`Worked ${i}`,steps:["Step 1","Step 2"]}})),
 reasoningExample:{question:"Reasoning scenario: predict what happens if variable fails?",solution:"Because chain",explanation:"Step reasoning"}}],
 quiz:[mc(201)],faq:[{question:"FAQ scenario question?",answer:"FAQ answer"}],
 worksheetQuestions:[mc(301)],finalReview:{questions:[]},curveballQuestions:[]};
const clean=sanitizeGuide(JSON.parse(JSON.stringify(legacy)));
assert.ok(!JSON.stringify(clean).includes('"options"'),"options stripped deep incl nested/worksheet");
assert.ok(countAutoGradeableQuestions(clean)>=20,"11 practice + reuse reaches 20");
const picked=pickFinalTestQuestions(clean,20);
assert.strictEqual(picked.length,20); assert.ok(picked.every(q=>q.options.length===0&&q.format==="open-ended"));
console.log("cachedGuideFinalReuse: PASS");
