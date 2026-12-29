'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const {analyze,csv}=require('./lag');
const read=file=>fs.readFileSync(__dirname+'/'+file,'utf8').replaceAll('\r','').trim();
const demo=read('demo.csv'),pulses=read('pulses.csv');
const input=(...lines)=>['time_s,input,observed',...lines].join('\n');
const spans=r=>r.compatible.map(x=>[x.from,x.includeFrom,x.to]);

test('3-second example rejects ten, allows fifteen and brackets the delay',()=>{
  const r=analyze(demo);
  assert.deepEqual(spans(r),[[12,false,15]]);
  assert.equal(r.failed,1);
  assert.equal(r.trace.find(x=>x.match===false).time,15);
  assert.equal(analyze(demo,{delay:12}).failed,1);
  for(const delay of [12.000001,15])assert.equal(analyze(demo,{delay}).failed,0);
  assert.equal(analyze(demo,{delay:15.000001}).failed,1);
});

test('a first observation at twelve seconds can be consistent with a ten-second delay',()=>{
  const r=analyze(demo.replace('15,1,0','15,1,1'));
  assert.deepEqual(spans(r),[[9,false,12]]);
  assert.equal(r.failed,0);
});

test('variable step example constrains the clock instead of counting rows',()=>{
  const lines=['0,0,0'];
  for(let i=0;i<=12;i++)lines.push([1+5*i,1,Number(i>=11)].join(','));
  const r=analyze(input(...lines),{max:60});
  assert.deepEqual(spans(r),[[50,false,55]]);
  assert.equal(r.failed,9);
});

test('repeated input levels give disconnected intervals',()=>{
  const r=analyze(pulses);
  assert.deepEqual(spans(r),[[6,false,9],[15,false,17]]);
  assert.equal(r.observations,2);
  assert.equal(r.trace[2].match,null);
});

test('immediate response can require exactly zero',()=>{
  const r=analyze(input('0,0,0','1,1,1'),{delay:0});
  assert.deepEqual(spans(r),[[0,true,0]]);
  assert.equal(r.failed,0);
});
test('no excitation leaves the full range possible',()=>{
  const r=analyze(input('12,3,3','15,3,3'));
  assert.deepEqual(spans(r),[[0,true,20]]);
  assert.ok(r.trace.every(x=>x.prehistory));
});
test('conflicting evidence is never marked compatible',()=>{
  const r=analyze(input('0,0,0','1,1,1','2,1,0'));
  assert.equal(r.bestMisses,1);
  assert.equal(r.closest.length,2);
  assert.deepEqual(r.compatible,[]);
});
test('inclusive tolerance and fractional edge comparisons are exact',()=>{
  const r=analyze(input('0,-1,','0.1,0.1,','0.3,0.1,0.3'),{delay:0.2,tolerance:0.2});
  assert.equal(r.failed,0);
  assert.deepEqual(spans(r),[[0,true,.2]]);
  assert.equal(r.trace[2].sourceLine,3);
});
test('an edge at the search maximum is still included',()=>{
  const r=analyze(input('0,0,','4,2,','9,2,2'),{delay:5,max:5});
  assert.deepEqual(spans(r),[[0,true,5]]);
});
test('line numbers include skipped rows and missing observations stay empty',()=>{
  const r=analyze('\uFEFF'+input('0,1,','','5,2,1').replaceAll('\n','\r\n'));
  assert.equal(r.trace[1].line,4);
  assert.match(csv(r),/2,0,1,,1,,2,true/);
});

test('compare sweep against independent direct lookup at every half second',()=>{
  let seed=1313;
  function rand(n){seed=(seed*48271)%2147483647;return seed%n}
  for(let trial=0;trial<70;trial++){
    let t=0;
    const samples=Array.from({length:18},(_,i)=>[t+=1+rand(3),rand(4),i&&rand(3)===0?null:rand(4)]);
    const text=input(...samples.map(x=>x.join(',')));
    const tolerance=rand(2);
    const r=analyze(text,{delay:0,tolerance});
    let min=Infinity;
    for(let d=0;d<=20;d+=.5){
      const count=samples.filter(([at,,y])=>{
        const source=samples.filter(([when])=>when<=at-d).at(-1)||samples[0];
        return y!==null&&Math.abs(source[1]-y)>tolerance;
      }).length;
      min=Math.min(min,count);
      const active=r.bands.filter(b=>d<=b.to&&(d>b.from||(b.includeFrom&&d===b.from)));
      assert.equal(active.length,1);
      assert.equal(active[0].misses,count);
    }
    assert.equal(r.bestMisses,min);
  }
});

test('invalid rows, ordering and limits fail closed',()=>{
  for(const raw of ['x',input('1,2,'),input('0,,3'),input('1,2,3','1,2,3'),input('3,1,2','2,1,2'),
    input('0,NaN,2'),input('0,3,4,5'),input('-1,0,0'),input('0.0000001,1,1'),'x'.repeat(65537),
    input(...Array.from({length:501},(_,i)=>i+',0,0'))]) assert.throws(()=>analyze(raw));
  for(const option of [{delay:21},{max:0},{delay:null},{tolerance:-1},{tolerance:'1e2'},{max:Infinity}])
    assert.throws(()=>analyze(demo,option));
});

test('CLI distinguishes checks from invalid commands and preserves reports',()=>{
  const run=(...args)=>spawnSync(process.execPath,['lag.js',...args],{cwd:__dirname,encoding:'utf8'});
  const fail=run('demo.csv','--check');
  assert.equal(fail.status,1);
  assert.deepEqual(JSON.parse(fail.stdout),analyze(demo));
  assert.equal(run('demo.csv','--delay=15','--check').status,0);
  assert.equal(run('pulses.csv','--csv').stdout,csv(analyze(pulses)));
  for(const args of [[],['.'],['demo.csv','--max=5'],['demo.csv','--csv','--csv'],['demo.csv','--invalid']]){
    const r=run(...args);assert.equal(r.status,2);assert.equal(r.stdout,'');
  }
});

test('the browser loads its engine before analysis and embeds both sample files',()=>{
  const html=read('index.html');
  assert.ok(html.includes(demo)&&html.includes(pulses));
  const script=html.indexOf('<script src="lag.js"></script>');
  assert.ok(script>=0 && script<html.indexOf('LagBounds.analyze('));
});

test('common coverage is inclusive, with a fixed denominator across probes',()=>{
  for(const delay of [0,4,10,12]){
    const r=analyze(demo,{history:'common',max:12,delay});
    assert.equal(r.coverageStart,12);
    assert.equal(r.observations,7);
    assert.equal(r.excluded,4);
    assert.equal(r.trace[4].excluded,false);
    assert.equal(r.trace.filter(x=>x.match!==null).length,7);
    assert.equal(r.trace[0].predicted,delay===0?0:null);
    assert.equal(r.trace[0].sourceLine,delay===0?2:null);
    assert.equal(r.trace[0].match,null);
    assert.equal(r.failed,r.trace.filter(x=>x.match===false).length);
  }
});
test('excluded measurements never distort scoring and earlier input steps still matter',()=>{
  const data=input('50.1,0,9','51,1,','52.1,1,0','52.5,1,1');
  const r=analyze(data,{delay:1.2,max:2,history:'common'});
  assert.deepEqual(spans(r),[[1.1,false,1.5]]);
  assert.equal(r.failed,0);
  assert.equal(r.excluded,1);
  assert.equal(r.trace[1].excluded,false);
  assert.deepEqual(spans(analyze(data,{max:2,delay:1.2})),[]);
  assert.match(csv(r),/prehistory,excluded/);
  assert.doesNotMatch(csv(analyze(demo)),/excluded/);
});
test('reject invalid policy and empty common coverage',()=>{
  assert.throws(()=>analyze(pulses,{history:'common'}),/No observations/);
  assert.throws(()=>analyze(demo,{history:'other'}),/history/);
});
test('CLI uses the same eligible samples for the report and the check',()=>{
  const result=spawnSync(process.execPath,['lag.js','demo.csv','--history=common','--delay=15','--check'],{cwd:__dirname,encoding:'utf8'});
  assert.equal(result.status,0);
  assert.equal(JSON.parse(result.stdout).excluded,7);
});
