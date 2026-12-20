import assert from 'node:assert/strict';
import test from 'node:test';
import { decoder } from './renderer.mjs';
import { renderSSE } from './live.mjs';
const read=source=>decoder()(source,true);
const list=[
 'root = Stack([intro, card, tasks])',
 'intro = Text("Control Room", "heading")',
 'card = Card("Line B", [Text("All sensors responding")])',
 'tasks = ListBlock([first, second], "number", "small")',
 'first = ListItem("Inspect outlet", "Observed 104.2 kPa")',
 'second = ListItem("Compare baseline")',
].join('\n');
test('read-only Text, titled Card and standard numbered ListBlock use unchanged source',()=>{
 const result=read(list);
 for(const row of ['TEXT|Control Room|1','GROUP|Card|column|8|outline','TEXT|Line B|1','TEXT|All sensors responding|0','GROUP|Stack|column|4|','TEXT|1. Inspect outlet|1','TEXT|Observed 104.2 kPa|0','TEXT|2. Compare baseline|1']) assert.ok(result.includes(row+'\n'),row);
 assert.doesNotMatch(result,/(?:^|\n)(?:APPLY|LEVEL|INERT)\|/);
 assert.match(result,/END\|1\n$/);
});
test('existing Card layout and canonical read-only Card style keywords',()=>{
 const result=read('root = Stack([old, canonical, clear])\nold = Card([TextContent("a","default")], "outline", "row", "m")\ncanonical = Card([TextContent("b")], "card")\nclear = Card([TextContent("c")], "clear")');
 assert.match(result,/GROUP\|Card\|row\|10\|outline/);
 assert.match(result,/GROUP\|Card\|column\|8\|default/);
 assert.match(result,/GROUP\|Card\|column\|8\|ghost/);
});
test('rejects malformed Card signatures and behavior inside all new read-only widgets',()=>{
 const bullet='root = Stack([list])\nlist = ListBlock([item])\nitem = ';
 for(const source of [
  'root = Stack([Card("title", "outline")])',
  'root = Stack([Card([Text("x")], [Text("y")])])',
  'root = Stack([Card("title", [Text("x")], "row")])',
  'root = Stack([Card("title", [Level("target", 42)])])',
  'root = Stack([Card("title", [Button("Run", @ApplyLevel())])])',
  'root = Stack([ListBlock([Text("a")])])',
  'root = Stack([ListBlock([ListItem("a")], "image")])',
  'root = Stack([ListItem("loose")])',
  bullet+'ListItem("Image", null, {src:"https://example.invalid/sample.png",alt:"sample"})',
  bullet+'ListItem("Label", null, null, "Act")',
  bullet+'ListItem("Action", null, null, null, @ApplyLevel())',
  bullet+'ListItem("No|pipe")',
  'root = Stack([Form("manual", [Text("a")])])',
 ]) assert.throws(()=>read(source),undefined,source);
});
test('interrupted compatibility stream never emits final records',async()=>{
 const s='data: '+JSON.stringify({choices:[{delta:{content:list+'\n'},finish_reason:null}]})+'\n\n';
 const frames=[];
 await assert.rejects(renderSSE(new Response(s,{headers:{'Content-Type':'text/event-stream'}}),f=>frames.push(f)),/without \[DONE\]/);
 assert.ok(frames.length>0);
 assert.ok(frames.every(f=>f.endsWith('END|0\n')));
});

test('canonical Table and Metric preserve row associations and distinguish null, missing, and text',()=>{
 const source=[
  'root = Stack([Metric("Speed", -4.25), Table([batch, amount])])',
  'batch = Col("Batch", ["first", "second", "third", ""])',
  'amount = Col("Value", [1-3, null, true])',
 ].join('\n');
 const output=read(source);
 const items=['READOUT|Speed|-4.25|','TEXT|Row 1|1','TEXT|Batch: "first"|0','TEXT|Value: -2|0',
  'TEXT|Row 2|1','TEXT|Batch: "second"|0','TEXT|Value: [null]|0','TEXT|Row 3|1',
  'TEXT|Batch: "third"|0','TEXT|Value: true|0','TEXT|Row 4|1','TEXT|Batch: ""|0','TEXT|Value: [not supplied]|0'];
 let previous=-1;
 for(const item of items){
  const index=output.indexOf(item+'\n');
  assert.ok(index>previous,item);
  previous=index;
 }
 assert.doesNotMatch(output,/(?:^|\n)(?:LEVEL|APPLY|INERT)\|/);
 const empty=read('root = Stack([Table([Col("No readings")])])');
 assert.match(empty,/TEXT\|No readings\|1\nTEXT\|No rows\|0/);
});

test('table accepts bounded static expressions, but never runs a function, binding or action',()=>{
 const expr=v=>'root = Stack([Table([Col("Area", ['+v+'])])])';
 assert.match(read(expr('values[1].name')+'\nvalues = [{name:"east"},{name:"west"}]'),/TEXT\|Area: "west"\|0/);
 for(const expression of ['@ApplyLevel()','@OpenUrl("https://example.invalid")','@Count([1,2])','@Unregistered()',
  '$feed','[{key:2}]','{key:2}','Text("nested")','[1,2]','"bad|pipe"','"bad\\nline"',
  '{k:"Num",v:42}','{k:"BinOp",op:"+",left:{k:"Num",v:1},right:{k:"Num",v:2}}',
  '{key:2}.__proto__','{key:2}["constructor"]','[{constructor:2}].constructor','"x"["toString"]',
  '1-1 ? 0 : 1','1e300 * 1e300'
 ]) assert.throws(()=>read(expr(expression)),undefined,expression);
 for(const source of [
  'root = Stack([Table([Col("Area", [1])])])\n$unused = 3',
  'root = Stack([Table([Col("Area", [1])])])\nfeed = Query("list", {}, {})',
  'root = Stack([Form("Order",[Input("name"),Button("Send",@ToAssistant("send"))])])',
  'root = Stack([Input("search","Find")])',
  'root = Stack([Select("team",[SelectItem("a","A")])])',
  'root = Stack([Table([Col("Only",[0,1,2,3,4,5,6])])])',
  'root = Stack([Table([Col("Area",[1]),Col("area",[2])])])',
  'root = Stack([Table([Col("area",[1]),Col("b",[1]),Col("c",[1]),Col("Four",[1])])])',
  'root = Stack([Table([Button("No", @ApplyLevel())])])',
  'root = Stack([Table([Col("Not data", {k:"Arr",els:[{k:"Num",v:42}]})])])',
  'root = Stack([Table([Col("Not data", spoof)])])\nspoof = [{k:"Num",v:42}]',
  'root = Stack([Table([{type:"element",typeName:"Col",props:{label:"Spoof",data:[42]},componentId:"root.1",partial:false}])])',
  'root = Stack([Col("Orphan",[1])])',
  'root = Stack([Metric("d", $value)])',
  'root = Stack([Metric("d", 1e-310)])',
 ]) assert.throws(()=>read(source),undefined,source);
});

test('a partial column never appears as final or shifts another column’s values',()=>{
 const d=decoder();
 const start='root = Stack([Text("Telemetry"),Table([left,right])])\nleft = Col("Left",[1])\n';
 const before=d(start,false);
 assert.ok(before?.includes('TEXT|Telemetry|0\n'));
 assert.doesNotMatch(before,/Row 1|Left:|Right:/);
 const mid=d(start+'right = Col("Right", [2',false);
 assert.ok(mid?.endsWith('END|0\n'));
 assert.doesNotMatch(mid,/Left:|Right:/);
 const after=d(start+'right = Col("Right", [2])',true);
 assert.match(after,/TEXT\|Left: 1\|0\nTEXT\|Right: 2\|0/);
});
