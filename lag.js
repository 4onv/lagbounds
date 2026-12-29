'use strict';
const LagBounds = (() => {
  const scale = 1e6;
  const maxBytes = 65536;
  const numeric = /^-?\d{1,9}(?:\.\d{1,6})?$/;
  function fixed(value, label, signed=false) {
    const s=String(value);
    if(!['string','number'].includes(typeof value) || !numeric.test(s) ||
       Math.abs(Number(s))>1e8 || (!signed && Number(s)<0))
      throw Error(label+' needs a '+(signed?'':'nonnegative ')+'decimal up to 100000000 with at most six decimal places.');
    // Parse as integer millionths to compare simultaneous changes exactly.
    const [whole,part='']=s.replace(/^-/,'').split('.');
    const n=Number(whole)*scale+Number(part.padEnd(6,'0'));
    return s.startsWith('-')&&n ? -n : n;
  }
  function parse(text){
    if(typeof text!=='string'||new TextEncoder().encode(text).length>maxBytes)
      throw Error('Use a CSV up to 64 KiB.');
    const lines=text.replace(/^\uFEFF/,'').split(/\r\n?|\n/);
    if(lines[0]!=='time_s,input,observed')throw Error('Expected header time_s,input,observed');
    const rows=[];
    for(let i=1;i<lines.length;i++){
      if(!lines[i])continue;
      const line=i+1, fields=lines[i].split(',');
      if(fields.length!==3)throw Error('Line '+line+' needs three columns.');
      const t=fixed(fields[0],'Time on line '+line);
      if(rows.length && t<=rows.at(-1).t)throw Error('Time must increase on line '+line+'.');
      const u=fixed(fields[1],'Input on line '+line,true);
      const y=fields[2]===''?null:fixed(fields[2],'Observation on line '+line,true);
      rows.push({line,t,u,y});
      if(rows.length>500)throw Error('Use at most 500 rows.');
    }
    if(!rows.some(r=>r.y!==null))throw Error('Include at least one output observation.');
    return rows;
  }

  // Sweep from delay zero. At d = t - step.time the new level still
  // applies. Only immediately to the right does the previous level apply.
  function analyze(text,{delay='10',max='20',tolerance='0',history='hold'}={}){
    const rows=parse(text);
    const cap=fixed(max,'Search maximum'), probe=fixed(delay,'Test delay'), tol=fixed(tolerance,'Tolerance');
    if(!cap||probe>cap)throw Error('Use a positive maximum at least as large as the test delay.');
    if(!['hold','common'].includes(history))throw Error('Choose history hold or common.');
    // Apply one fixed cutoff to every candidate, including the tested delay.
    // The first retained sample can refer back to the first logged input.
    const cutoff=rows[0].t+(history==='common'?cap:0);
    let misses=0,observations=0,excluded=0;
    const jumps=new Map(),steps=[];
    const bad=(a,b)=>Number(Math.abs(a-b)>tol);
    for(let j=0;j<rows.length;j++){
      const {t,u,y}=rows[j];
      if(j && u!==rows[j-1].u)steps.push(j);
      if(y===null)continue;
      if(t<cutoff){excluded++;continue;}
      observations++;
      misses+=bad(u,y);
      for(let k=steps.length-1;k>=0;k--){
        const i=steps[k],edge=t-rows[i].t;
        if(edge>=cap)break;
        const delta=bad(rows[i-1].u,y)-bad(rows[i].u,y);
        if(delta)jumps.set(edge,(jumps.get(edge)||0)+delta);
      }
    }
    if(!observations)throw Error('No observations have full input history. Reduce the maximum delay or supply an earlier input record.');
    const bands=[];
    let start=0,best=Infinity;
    function push(end){
      bands.push({from:start/scale,includeFrom:bands.length===0,to:end/scale,misses});
      best=Math.min(best,misses);
      start=end;
    }
    for(const [edge,delta] of [...jumps].sort(([a],[b])=>a-b)){
      if(!delta)continue;
      push(edge);
      misses+=delta;
    }
    push(cap);
    const closest=bands.filter(b=>b.misses===best);
    const trace=[];
    let i=0,failed=0;
    for(const {t,u,y,line} of rows){
      while(i+1<rows.length && rows[i+1].t<=t-probe)i++;
      const unknown=history==='common' && t-probe<rows[0].t;
      const predicted=rows[i].u, match=y===null||t<cutoff?null:!bad(predicted,y);
      if(match===false)failed++;
      trace.push({line,time:t/scale,input:u/scale,observed:y===null?null:y/scale,
        predicted:unknown?null:predicted/scale,match,excluded:y!==null&&t<cutoff,sourceLine:unknown?null:rows[i].line,prehistory:t-probe<rows[0].t});
    }
    return {schemaVersion:1,history,excluded,coverageStart:cutoff/scale,delay:probe/scale,max:cap/scale,tolerance:tol/scale,observations,
      failed,bestMisses:best,closest,compatible:best===0?closest:[],bands,trace};
  }

  function csv(r){
    const lines=['line,time_s,input,observed,predicted,match,input_line,prehistory'+(r.history==='common'?',excluded':'')];
    for(const x of r.trace)
      lines.push([x.line,x.time,x.input,x.observed,x.predicted,x.match,x.sourceLine,x.prehistory,...(r.history==='common'?[x.excluded]:[])].join(','));
    return lines.join('\n')+'\n';
  }
  return {analyze,csv,maxBytes};
})();

if(typeof module!=='undefined' && module.exports){
  module.exports=LagBounds;
  if(require.main===module){
    const fs=require('node:fs');
    try{
      const [file,...args]=process.argv.slice(2),options={},seen=new Set();
      const usage='Usage: node lag.js FILE.csv [--delay=10] [--max=20] [--tolerance=0] [--history=hold|common] [--csv] [--check]';
      if(!file||file.startsWith('--'))throw Error(usage);
      for(const flag of args){
        const m=/^--(?:(delay|max|tolerance|history)=(.+)|(csv|check))$/.exec(flag);
        if(!m||seen.has(m[1]||m[3]))throw Error(usage);
        seen.add(m[1]||m[3]);
        if(m[1])options[m[1]]=m[2];
      }
      const info=fs.statSync(file);
      if(!info.isFile()||info.size>LagBounds.maxBytes)throw Error('Use a regular file up to 64 KiB.');
      const text=new TextDecoder('utf8',{fatal:true}).decode(fs.readFileSync(file));
      const result=LagBounds.analyze(text,options);
      process.stdout.write(seen.has('csv')?LagBounds.csv(result):JSON.stringify(result,null,2)+'\n');
      if(seen.has('check')&&result.failed)process.exitCode=1;
    }catch(error){console.error(error.message);process.exitCode=2}
  }
}
