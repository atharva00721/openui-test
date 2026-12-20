import { createLibrary, createStreamingParser, defineComponent, defineAction, action, dataSources, evaluate, parseExpression, tokenize } from '@openuidev/lang-core';
import { z } from 'zod';

const widget = (name, description, props) =>
  defineComponent({name, description, props:z.object(props), component:null});
const readout = widget('Readout','A large numerical readout with a unit',{label:z.string(),value:z.number(),unit:z.string()});
const spark = widget('History','Recent percentage values for a bar chart',{label:z.string(),values:z.array(z.number())});
const slider = widget('Level','A local interactive percentage control',{label:z.string(),initial:z.number()});
const button = widget('Apply','Commit the selected level locally',{label:z.string()});
export const library = createLibrary({id:'spectre-lvgl',root:'Panel',components:[
  widget('Panel','An LVGL panel made of a short vertical list of native widgets',{
    title:z.string(), widgets:z.array(z.union([readout.ref,spark.ref,slider.ref,button.ref]))
  }),readout,spark,slider,button
]});
export const demoProgram = [
  'root = Panel("WORKBENCH AIR", [metric, control, chart, action])',
  'metric = Readout("AIRFLOW", 42, "%")',
  'control = Level("Target airflow", 42)',
  'action = Apply("Apply to simulator")',
  'chart = History("RECENT READINGS", [17, 26, 32, 28, 48, 56, 45, 67, 63, 78])',
].join('\n');
// Bounded subset of the default-library positional signatures. Recursive
// children resolve through the official parser and are validated below.
const children=z.array(z.any());
const direction=z.enum(['row','column','col']).optional();
const gap=z.enum(['none','xs','s','m','l','xl']).optional();
const stackProps={children,direction,gap,title:z.string().optional()};
const stack=widget('Stack','Lay out children in a row or column',stackProps);
// Card(children, variant, direction, gap) is the existing library signature.
// The official v1 fixture library also defines a static Card(title, children).
// Accept the two positional shapes here; compose validates their pairings.
const card=widget('Card','A grouped section or a read-only titled fixture card',{
  children:z.union([children,z.string()]),
  variant:z.union([z.string(),children]).nullish(),direction,gap
});
const fixtureText=widget('Text','Read-only fixture text with a body or heading variant',{
  text:z.string(),variant:z.enum(['body','heading']).optional()
});
const listBlock=widget('ListBlock','Read-only numbered ListItem widgets',{
  items:children,variant:z.enum(['number','image']).optional(),size:z.enum(['default','small']).optional()
});
const listItem=widget('ListItem','Read-only numbered item; images and actions are not supported',{
  title:z.string(),subtitle:z.string().optional(),
  image:z.object({src:z.string(),alt:z.string()}).optional(),
  actionLabel:z.string().optional(),action:action().optional()
});
// Canonical v1 fixture shapes. Read-only table rows use only native groups and
// text labels, so values stay paired with headers on narrower displays.
const table=widget('Table','A bounded, static table of labeled scalar cells',{columns:children});
const column=widget('Col','A column of read-only cell data',{label:z.string(),data:children.optional()});
const metric=widget('Metric','A read-only labeled number',{label:z.string(),value:z.number()});
const stat=widget('Stat','A read-only labeled number; also accepts decimal text',{
  label:z.string(),value:z.union([z.number(),z.string()])
});
const cardHeader=widget('CardHeader','A native heading in a card',{title:z.string()});
const text=widget('TextContent','A text label or heading',{text:z.string(),size:z.string().nullish()});
const buttons=widget('Buttons','A group of buttons',{buttons:children,direction});
const compatButton=widget('Button','Button with an optional local simulator action',{
  label:z.string(),action:action().optional(),variant:z.string().nullish(),type:z.string().nullish(),size:z.string().nullish()
});
const applyLevel=defineAction({name:'ApplyLevel',description:'Commit the current simulator level only',params:z.object({})});
export const stackLibrary=createLibrary({
  id:'spectre-lvgl-stack',root:'Stack',components:[stack,card,cardHeader,text,fixtureText,listBlock,listItem,table,column,metric,stat,buttons,compatButton,readout,spark,slider,button],
  actions:[applyLevel]
});

export const layoutPrograms=Object.freeze({
  desk:demoProgram,
  focus:[
    'root = Stack([title, summary, controls, actions], "column", "s")',
    'title = TextContent("DESK FOCUS", "large-heavy")',
    'summary = Card([headline, note], null, "row", "m")',
    'headline = Readout("NOISE", 37, " dB")',
    'note = TextContent("A quiet workspace", "small")',
    'controls = Card([target, history], null, "column", "s")',
    'target = Level("Focus timer", 42)',
    'actions = Buttons([apply], "row")',
    'apply = Button("Apply focus setting", @ApplyLevel(), "primary")',
    'history = History("RECENT NOISE", [12, 90, 28, 64, 34, 49])'
  ].join('\n'),
  overview:[
    'root = Stack([title, columns, note], "column", "m")',
    'title = TextContent("DESK OVERVIEW", "large-heavy")',
    'columns = Stack([left, right], "row", "m")',
    'left = Card([header, samples], null, "column", "s")',
    'header = TextContent("AIR QUALITY", "small-heavy")',
    'right = Card([TextContent("LIGHT", "small-heavy"), lux, uptime], null, "column", "s")',
    'lux = Readout("AMBIENT", 260, " lx")',
    'uptime = Readout("SESSION", 54, " min")',
    'samples = History("RECENT AIRFLOW", [22, 38, 56, 44, 35, 50, 78, 69])',
    'note = TextContent("Local demo readings")'
  ].join('\n')
});

const safe = value=>String(value??'').replace(/[^ -~]/g,' ').replaceAll('|',' ').slice(0,64);
const percent = n=>Number.isFinite(n)?Math.max(0,Math.min(100,Math.round(n))):0;

// Row footprints include spacing in panel.cpp. Reject unsupported final
// layouts instead of arming a panel whose controls were silently omitted.
const rowHeight={Readout:57,History:82,Level:68,Apply:41};
function validateLayout(title,nodes){
  if(!safe(title).trim()||!nodes.length)throw Error('Expected a named, non-empty panel');
  let levels=0,buttons=0,height=77;
  for(const n of nodes){
    if(n?.type!=='element'||n.partial||n.hasDynamicProps||!Object.hasOwn(rowHeight,n.typeName))
      throw Error('Only static panel widgets are supported');
    if(!safe(n.props.label).trim())throw Error('Empty widget label');
    if(n.typeName==='Level')levels++;
    if(n.typeName==='Apply')buttons++;
    if(n.typeName==='History'&&(!n.props.values?.length||n.props.values.length>18))
      throw Error('History requires 1 to 18 samples');
    height+=rowHeight[n.typeName];
  }
  if(levels>1||buttons>1||buttons>levels)throw Error('At most one Level and one Apply; Apply requires Level');
  if(height>360)throw Error('Panel exceeds the 480x360 display');
}
const groupGap={none:0,xs:4,s:6,m:10,l:14,xl:18};
const sizeMap={default:0,small:0,'small-heavy':0,medium:0,'medium-heavy':1,large:1,'large-heavy':2};
const cardVariants={default:'default',outline:'outline',ghost:'ghost',card:'default',sunk:'outline',clear:'ghost'};
const buttonVariants=new Set(['primary','secondary','tertiary','outline','ghost']);
const tableOps=new Set(['+','-','*','/','%']);
const safeTableKey=key=>typeof key==='string'&&key.length<=64&&key!=='prototype'&&!Object.hasOwn(Object.prototype,key);
const rejectTableLookup=()=>{throw Error('Table cell attempted a runtime lookup');};
const tableEvalCtx=Object.freeze({getState:rejectTableLookup,resolveRef:rejectTableLookup});
// Read and parse the original prop expression from the official parser's
// provenance. Never treat a materialized user object as an internal AST.
function tableConstants(expr,formulas,budget){
  function parse(text){return parseExpression(tokenize(text));}
  const visiting=new Set();
  function checked(node,depth=0){
    if(!node||++budget.nodes>192||depth>8)
      throw Error('Table cell expression exceeds the supported static subset');
    const child=next=>checked(next,depth+1);
    switch(node.k){
      case 'Null': return node;
      case 'Num': if(Number.isFinite(node.v))return node;break;
      case 'Bool': if(typeof node.v==='boolean')return node;break;
      case 'Str': if(typeof node.v==='string'&&node.v.length<=64)return node;break;
      case 'Ref': {
        if(visiting.has(node.n)||!Object.hasOwn(formulas,node.n))break;
        visiting.add(node.n);
        const target=child(parse(formulas[node.n]));
        visiting.delete(node.n);
        return target;
      }
      case 'Arr':
        if(node.els.length>12)break;
        return {...node,els:node.els.map(child)};
      case 'Obj':
        if(node.entries.length>12||!node.entries.every(([key])=>safeTableKey(key)))break;
        return {...node,entries:node.entries.map(([key,v])=>[key,child(v)])};
      case 'UnaryOp':
        if(node.op!=='-')break;
        return {...node,operand:child(node.operand)};
      case 'BinOp':
        if(!tableOps.has(node.op))break;
        return {...node,left:child(node.left),right:child(node.right)};
      case 'Member':
        if(!safeTableKey(node.field))break;
        return {...node,obj:child(node.obj)};
      case 'Index': {
        const index=child(node.index);
        if(!['Num','Str','Null'].includes(index.k)||(index.k==='Str'&&!safeTableKey(index.v)))break;
        return {...node,obj:child(node.obj),index};
      }
    }
    throw Error('Table cells accept static literals, arithmetic, or literal property access only');
  }
  // Validate all expression nodes before evaluating. No function, binding,
  // action, runtime reference, prototype key or callback can execute here.
  return evaluate(checked(parse(expr)),tableEvalCtx);
}
const modelAction=n=>n?.k==='Comp'&&n.name==='ApplyLevel'&&n.fn===true&&n.args?.length===0;

function compose(root,done,readSources){
  let provenance;
  let count=0,levels=0,applies=0,leaves=0;
  const records=[];
  const require=(test,message)=>{if(!test)throw Error(message);};
  const staticText=(value,limit=64)=>{
    require(typeof value==='string'&&value.length<=limit&&value.trim()&&safe(value)===value,
      'Use nonempty ASCII text without pipe separators');
    return value;
  };
  const countNode=(depth)=>require(depth<=5&&++count<=30,'Layout exceeds 5 levels or 30 widgets');
  function walk(n,depth,buttonsOnly=false,readOnly=false){
    if(n?.type!=='element'||n.partial){
      if(done)throw Error('Unsupported or incomplete LVGL component');
      return;
    }
    countNode(depth);
    const v=n.props;
    if(buttonsOnly)require(['Apply','Button'].includes(n.typeName),'Buttons may only contain buttons');
    switch(n.typeName){
      case 'Table': {
        // The streaming parser may temporarily omit unresolved columns.
        // Publish the entire table in the validated final frame only.
        if(!done)return;
        require(Array.isArray(v.columns)&&v.columns.length>0&&v.columns.length<=3,'Use a table of 1 to 3 columns');
        require(v.columns.every(c=>c?.type==='element'&&!c.partial),'Expected complete Col widgets');
        const expressionBudget={nodes:0};
        provenance??=readSources();
        const columnIds=provenance?.components[n.componentId]?.props.columns?.components;
        require(Array.isArray(columnIds)&&columnIds.length===v.columns.length,
          'Table needs real Col components, not data objects');
        const columns=v.columns.map((c,index)=>{
          require(c.typeName==='Col'&&columnIds[index]===c.componentId,'Use only Col widgets in a table');
          const columnSource=provenance.components[c.componentId]?.props;
          require(columnSource?.label,'Missing Col source');
          const label=staticText(c.props.label,24);
          const data=columnSource.data?tableConstants(columnSource.data.expr,provenance.formulas,expressionBudget):[];
          require(Array.isArray(data)&&data.length<=6,'Use at most 6 cells per column');
          const cells=Array.from(data,value=>{
            if(value===null)return '[null]';
            if(typeof value==='boolean')return String(value);
            if(typeof value==='number'){
              require(Number.isFinite(value),'Table numbers must be finite');
              return Object.is(value,-0)?'-0':String(value);
            }
            require(typeof value==='string','Table cells must be string, finite number, boolean, or null');
            require(safe(value)===value,'Table strings must be printable ASCII without pipe separators');
            return JSON.stringify(value);
          });
          return {label,cells};
        });
        require(new Set(columns.map(c=>c.label.trim().toLowerCase())).size===columns.length,'Table column labels must be unique');
        records.push('GROUP|Stack|column|6|');
        const rowCount=Math.max(...columns.map(c=>c.cells.length));
        if(!rowCount){
          for(const c of columns){
            countNode(depth+1);
            records.push('TEXT|'+c.label+'|1');
            leaves++;
          }
          countNode(depth+1);
          records.push('TEXT|No rows|0');
          leaves++;
        }
        for(let index=0;index<rowCount;index++){
          countNode(depth+1);
          records.push('GROUP|Card|column|4|outline');
          countNode(depth+2);
          records.push('TEXT|Row '+(index+1)+'|1');
          leaves++;
          for(const c of columns){
            countNode(depth+2);
            const text=staticText(c.label+': '+(c.cells[index]??'[not supplied]'));
            records.push('TEXT|'+text+'|0');
            leaves++;
          }
          records.push('CLOSE');
        }
        records.push('CLOSE');
        return;
      }
      case 'Col': throw Error('A Col must be inside Table');
      case 'Metric': case 'Stat': {
        require(!n.hasDynamicProps,'Reactive metrics are not supported');
        let value=v.value;
        if(typeof value==='string'){
          require(value.length<=32&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value),
            'Stat needs a finite number or decimal text');
          const nonzero=/[1-9]/.test(value.split(/[eE]/,1)[0]);
          value=Number(value);
          require(value!==0||!nonzero,'Stat value underflows the native readout');
        }
        // The host's decimal parser rejects subnormal numbers. Reject here
        // rather than producing wire that the embedded renderer can't load.
        require(Number.isFinite(value)&&(value===0||Math.abs(value)>=2.2250738585072014e-308),
          'Metric or Stat needs a finite number supported by the native readout');
        records.push('READOUT|'+staticText(v.label)+'|'+(Object.is(value,-0)?'-0':String(value))+'|');
        break;
      }
      case 'ListBlock': {
        require(!n.hasDynamicProps,'Reactive lists are not supported');
        require(!v.variant||v.variant==='number','Only numbered, read-only lists are supported');
        require(Array.isArray(v.items)&&v.items.length<=6,'Use a list of 1 to 6 items');
        if(done)require(v.items.length>0,'Use a list of 1 to 6 items');
        records.push('GROUP|Stack|column|'+(v.size==='small'?4:6)+'|');
        let idx=0;
        for(const item of v.items){
          if(item?.type!=='element'||item.partial){
            if(done)throw Error('Expected a valid ListItem');
            continue;
          }
          require(item.typeName==='ListItem'&&!item.hasDynamicProps,'Use only static ListItem widgets in a list');
          const p=item.props;
          require(p.image==null&&p.actionLabel==null&&p.action==null,'List images and actions are not supported');
          const prefix=String(++idx)+'. ';
          countNode(depth+1);
          records.push('GROUP|Card|column|4|ghost');
          countNode(depth+2);
          records.push('TEXT|'+prefix+staticText(p.title,64-prefix.length)+'|1');
          leaves++;
          if(p.subtitle!=null){
            countNode(depth+2);
            records.push('TEXT|'+staticText(p.subtitle)+'|0');
            leaves++;
          }
          records.push('CLOSE');
        }
        records.push('CLOSE');
        return;
      }
      case 'ListItem': throw Error('A ListItem must be inside ListBlock');
      case 'Stack': case 'Card': case 'Buttons': {
        if(n.typeName==='Card'&&typeof v.children==='string'){
          require(!n.hasDynamicProps,'Reactive cards are not supported');
          require(Array.isArray(v.variant)&&v.direction==null&&v.gap==null,
            'Titled Card takes only a title and children');
          if(done)require(v.variant.length>0,'Empty titled Card');
          records.push('GROUP|Card|column|8|outline');
          countNode(depth+1);
          records.push('TEXT|'+staticText(v.children)+'|1');
          leaves++;
          for(const child of v.variant)walk(child,depth+1,false,true);
          records.push('CLOSE');
          return;
        }
        if(n.typeName==='Stack'&&depth>0)require(v.title==null,'Only the root Stack can have a display title');
        const children=n.typeName==='Buttons'?v.buttons:v.children;
        require(Array.isArray(children),'Expected layout children');
        if(done)require(children.length>0,'Empty layout group');
        const variant=n.typeName==='Card'&&v.variant!=null?v.variant:'';
        require(variant===''||(typeof variant==='string'&&Object.hasOwn(cardVariants,variant)),'Unsupported Card variant');
        records.push('GROUP|'+n.typeName+'|'+(v.direction==='row'?'row':'column')+'|'+(groupGap[v.gap]??8)+'|'+(cardVariants[variant]??''));
        for(const c of children)walk(c,depth+1,n.typeName==='Buttons',readOnly);
        records.push('CLOSE');
        return;
      }
      case 'Button': {
        if(v.variant!=null)require(buttonVariants.has(v.variant),'Unsupported Button variant');
        require(!v.type||v.type==='button','Only ordinary Button type is supported');
        require(!v.size||['s','m','l','sm','md','lg'].includes(v.size),'Unsupported Button size');
        require(!v.action||(!readOnly&&modelAction(v.action)),'Only the local @ApplyLevel() action is supported in interactive panels');
        require(safe(v.label).trim(),'Empty button label');
        if(v.action){applies++;records.push('APPLY|'+safe(v.label));}
        else records.push('INERT|'+safe(v.label));
        break;
      }
      default: {
        require(!n.hasDynamicProps,'Reactive bindings are not supported');
        switch(n.typeName){
          case 'CardHeader':
            records.push('TEXT|'+staticText(v.title)+'|1');
            break;
          case 'Text':
            records.push('TEXT|'+staticText(v.text)+'|'+(v.variant==='heading'?1:0));
            break;
          case 'TextContent':
            require(safe(v.text).trim(),'Empty text');
            require(!v.size||Object.hasOwn(sizeMap,v.size),'Unsupported TextContent size');
            records.push('TEXT|'+safe(v.text)+'|'+(sizeMap[v.size]??0));
            break;
          case 'Readout': case 'History': case 'Level': case 'Apply':
            require(safe(v.label).trim(),'Empty widget label');
            require(!readOnly||!(n.typeName==='Level'||n.typeName==='Apply'),'Titled Cards are read-only');
            if(n.typeName==='History')require(v.values?.length>0&&v.values.length<=18,'History requires 1 to 18 samples');
            if(n.typeName==='Level')levels++;
            if(n.typeName==='Apply')applies++;
            records.push(widgetRecord(n));
            break;
          default: throw Error('Unknown LVGL component: '+n.typeName);
        }
      }
    }
    leaves++;
  }
  const cardRoot=root.typeName==='Card';
  if(cardRoot){
    // Frame V1 keeps its single root Stack. Card is native; this only adds
    // its column parent without changing the uploaded OpenUI document.
    countNode(0);
    records.push('GROUP|Stack|column|0|');
    walk(root,1);
    records.push('CLOSE');
  }else walk(root,0);
  if(done){
    require(leaves>0,'Expected a visible widget');
    require(levels<=1&&applies<=levels,'At most one Level and one Apply; Apply requires Level');
  }
  const title=cardRoot?'OPENUI CARD':root.props.title==null?'SPECTRE DESK':staticText(root.props.title);
  require(title.trim(),'Empty Stack display title');
  return ['BEGIN|'+title,'COMPOSE',...records,'END|'+Number(done)].join('\n')+'\n';
}

function widgetRecord(n){
  const v=n.props;
  switch(n.typeName){
    case 'Readout': return 'READOUT|'+safe(v.label)+'|'+safe(v.value)+'|'+safe(v.unit);
    case 'History': return 'HISTORY|'+safe(v.label)+'|'+(Array.isArray(v.values)?v.values.slice(0,18).map(percent).join('|'):'');
    case 'Level': return 'LEVEL|'+safe(n.componentId??n.statementId??v.label)+'|'+safe(v.label)+'|'+percent(v.initial);
    case 'Apply': return 'APPLY|'+safe(v.label);
  }
}

export function decoder(){
  const p=createStreamingParser(library.toJSONSchema(),'Panel');
  const q=createStreamingParser(stackLibrary.toJSONSchema(),'Stack');
  return (source,done=false)=>{
    const composedRoot=/(?:^|\r?\n)\s*root\s*=\s*(Stack|Card)\s*\(/.exec(source)?.[1];
    const parsed=(composedRoot?q:p).set(source,done);
    const {root,meta,stateDeclarations,queryStatements,mutationStatements}=parsed;
    if(!root || root.typeName!==(composedRoot??'Panel')) {if(done)throw Error('Missing Panel, Stack, or Card root');return null;}
    if(done&&(meta.unresolved?.length||meta.errors?.length||meta.incomplete)) throw Error('Incomplete or invalid OpenUI program');
    if(composedRoot){
      if(done&&(Object.keys(stateDeclarations??{}).length||queryStatements?.length||mutationStatements?.length))
        throw Error('State, queries and mutations are not supported');
      try{return compose(root,done,()=>dataSources(parsed));}catch(error){if(done)throw error;return null;}
    }
    const nodes=Array.isArray(root.props.widgets)?root.props.widgets:[];
    if(done)validateLayout(root.props.title,nodes);
    return ['BEGIN|'+safe(root.props.title),...nodes.slice(0,8).flatMap(n=>{
      if(!n || n.type!=='element' || n.partial) return [];
      const rec=widgetRecord(n);
      return rec?[rec]:[];
    }),'END|'+Number(done)].join('\n')+'\n';
  };
}
