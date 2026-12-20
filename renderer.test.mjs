import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {decoder,demoProgram,layoutPrograms} from './renderer.mjs';
test('OpenUI root resolves named widgets and emits a native frame',()=>{
  const frame=decoder()(demoProgram,true);
  assert.match(frame,/LEVEL\|control\|Target airflow\|42/);
  assert.match(frame,/HISTORY\|RECENT READINGS\|17\|26/);
  assert.match(frame,/END\|1\n$/);
});
test('incremental parse keeps stable component identity and blocks Apply before END',()=>{
  const parse=decoder();
  const src=demoProgram.split('\n').slice(0,3).join('\n')+'\n';
  assert.match(parse(src),/LEVEL\|control\|Target airflow\|42/);
  assert.match(parse(src),/END\|0\n$/);
  assert.match(parse(demoProgram.replace('airflow", 42','airflow", 15'),true),/LEVEL\|control\|Target airflow\|15/);
});
test('invalid root is rejected on completion',()=>assert.throws(()=>decoder()('root = Missing()',true),/Missing Panel, Stack, or Card root/));
test('rejects panels the native display would silently drop or misrepresent',()=>{
  for(const widgets of [
    'Level("A",1), Level("B",2)', 'Apply("Now")',
    'History("No samples",[])', 'History("A",[1]), History("B",[1]), History("C",[1]), Level("D",4)'
  ]) assert.throws(()=>decoder()('root = Panel("Test", ['+widgets+'])',true));
});

test('two genuinely distinct layout documents use nested containers and custom input',()=>{
  let focus=decoder()(layoutPrograms.focus.replace('DESK FOCUS','Quiet session').replace('37, " dB"','48, " dB"'),true);
  let overview=decoder()(layoutPrograms.overview,true);
  assert.match(focus,/TEXT\|Quiet session\|2/);
  assert.match(focus,/GROUP\|Card\|row\|10/);
  assert.match(focus,/READOUT\|NOISE\|48\| dB/);
  assert.match(focus,/LEVEL\|target\|Focus timer\|42/);
  assert.match(focus,/APPLY\|Apply focus setting/);
  assert.match(overview,/GROUP\|Stack\|row\|10/);
  assert.doesNotMatch(overview,/LEVEL\||APPLY\|/);
});
test('an ordinary Stack/Card/Text/Buttons program renders no-action Button inert',()=>{
  const source='root = Stack([Card([TextContent("A"), Buttons([Button("Details")], "row")])])';
  assert.match(decoder()(source,true),/GROUP\|Card\|column.*\nTEXT\|A.*\nGROUP\|Buttons\|row.*\nINERT\|Details/);
});
test('arbitrary, malformed, or unresolved actions never arm a finished panel',()=>{
  for(const body of [
    'Level("X", 21), Button("Apply", @ToAssistant("text"))',
    'Level("X", 21), Button("Apply", Action([@ApplyLevel()]))',
    'Button("Apply", @ApplyLevel())',
    'TextContent("A"), missing',
    'Stack([4])',
    'TextContent("broken'
  ]) assert.throws(()=>decoder()('root = Stack(['+body+'])',true));
});

const shipIt=readFileSync(new URL('./examples/ship-it.oui',import.meta.url),'utf8');
test('the exact posted Renderer sample paints partial Card content before the disabled Button',()=>{
  const parse=decoder(), lines=shipIt.trimEnd().split('\n');
  assert.deepEqual(lines,['root = Card([h, s, b])','h = CardHeader("All green")',
    's = Stat("Tests", "188")','b = Button("Ship it")']);
  const early=parse(lines.slice(0,2).join('\n')+'\n');
  assert.match(early,/GROUP\|Stack\|column\|0\|\nGROUP\|Card\|column\|8\|\nTEXT\|All green\|1/);
  assert.doesNotMatch(early,/READOUT\||INERT\||APPLY\|/);
  const metric=parse(lines.slice(0,3).join('\n')+'\n');
  assert.match(metric,/READOUT\|Tests\|188\|\n/);
  assert.match(metric,/END\|0\n$/);
  assert.doesNotMatch(metric,/INERT\||APPLY\|/);
  const final=parse(shipIt,true);
  assert.match(final,/TEXT\|All green\|1\nREADOUT\|Tests\|188\|\nINERT\|Ship it\nCLOSE\nCLOSE\nEND\|1\n$/);
  assert.doesNotMatch(final,/LEVEL\||APPLY\|/);
});
test('a Card root accepts the same local Button action, not arbitrary action or readout text',()=>{
  assert.match(decoder()('root = Card([Level("Floor", 42), Button("Apply", @ApplyLevel())])',true),/APPLY\|Apply\n/);
  for(const source of [
    'root = Card([Level("Floor", 42), Button("Send", @OpenUrl("https://example.com"))])',
    'root = Card([Button("Apply", @ApplyLevel())])',
    'root = Card([Stat("Tests", "not a number")])',
    'root = Card([Stat("Tests", " 188 ")])',
    'root = Card([Stat("Tests", "1e-999")])',
    'root = Card([Stat("Tests", "1e1000")])'
  ])assert.throws(()=>decoder()(source,true));
  assert.match(decoder()('root = Card([Stat("Signed", "-0"), Stat("Number", 5.25)])',true),
    /READOUT\|Signed\|-0\|\nREADOUT\|Number\|5\.25\|/);
});
test('Form and Image remain unsupported in the published Card shape and as roots',()=>{
  for(const widget of ['Form([Text("No")])','Image("https://example.com/a.png", "No")']){
    assert.throws(()=>decoder()('root = Card([w])\nw = '+widget+'\n',true));
    assert.throws(()=>decoder()('root = '+widget+'\n',true));
  }
});
