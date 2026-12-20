import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const root=new URL('../',import.meta.url);
const json=readFileSync(new URL('test/fixtures/goattech-public-repos-20261220.json',root),'utf8');
const dummy=name=>({name,full_name:`GoatTech-42/${name}`,html_url:`https://github.com/GoatTech-42/${name}`,pushed_at:'2026-12-20T04:00:00Z',private:false,archived:false,size:50});
const inventory=[...JSON.parse(json),dummy('meshac'),dummy('unhinted'),{...dummy('test-private-entry'),private:true}];
const expected=['DataStorageV2','freefall','rustyrgb','lichii','Strata','magicschoolai-minecraft','easyeconomy','worldvault','OneLauncher','obsidian','traveller','nebula-cdn','goatbot','burrow','goated-world-gen','NEBULA-V2','goatpad-v1','goatexpansion'];
const files=['goattech/index.html','goattech/projects.json'];
const rows=html=>[...html.matchAll(/class="mrow" href="https:\/\/github\.com\/GoatTech-42\/([^\"]+)"/g)].map(m=>m[1]);
function run(t,records,{status=200,link=null,decision=null,alter=null}={}){
 const dir=mkdtempSync(join(tmpdir(),'goattech-project-generator-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 for(const sub of ['goattech','scripts'])mkdirSync(join(dir,sub));
 for(const f of [...files,'goattech/catalog.mjs','scripts/update-projects.mjs'])copyFileSync(new URL(f,root),join(dir,f));
 const read=()=>files.map(f=>readFileSync(join(dir,f),'utf8'));
 if(alter)alter(dir);
 const git=(...args)=>{
  const run=spawnSync('git',args,{cwd:dir,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  return run.stdout;
 };
 git('init','-q');
 git('config','user.email','goattech-test@example.invalid');
 git('config','user.name','Local fixture');
 git('add','goattech');
 git('commit','-qm','Last known good catalog');
 const base=git('rev-parse','HEAD').trim(),before=read();
 const args=decision?['--decision','decision.json']:[];
 if(decision)writeFileSync(join(dir,'decision.json'),JSON.stringify(decision(base)));
 writeFileSync(join(dir,'fixture.json'),JSON.stringify(records));
 writeFileSync(join(dir,'offline.mjs'),`import {readFile} from 'node:fs/promises';
 const data=await readFile(new URL('./fixture.json',import.meta.url),'utf8');
 globalThis.fetch=async url=>{
  if(url!=='https://api.github.com/users/GoatTech-42/repos?per_page=100&sort=pushed&type=owner')throw new Error('Unexpected network dependency');
  const link=${JSON.stringify(link)};
  return new Response(data,{status:${status},headers:link?{link}:{}});
 };
 await import('./scripts/update-projects.mjs');`);
 const result=spawnSync(process.execPath,['offline.mjs',...args],{cwd:dir,encoding:'utf8',timeout:8000});
 if(result.error)throw result.error;
 return {result,before,after:read(),base,git};
}

test('same ordered 18 in generated JSON and API-independent HTML, no curation regressions',t=>{
 const refreshed=inventory.map(r=>r.name==='aqua'?{...r,pushed_at:'2026-12-19T12:00:00Z'}:r);
 const {result,after,before,base,git}=run(t,refreshed);
 assert.equal(result.status,0,result.stderr);
 const candidate=JSON.parse(result.stdout).commit;
 assert.equal(git('rev-parse','HEAD').trim(),base);
 assert.equal(git('rev-parse',`${candidate}^`).trim(),base);
 assert.equal(git('diff','--cached','--name-only'),'');
 assert.deepEqual(after,before);
 assert.deepEqual(git('diff-tree','--no-commit-id','--name-only','-r',candidate).trim().split('\n'),files);
 const html=git('show',`${candidate}:${files[0]}`);
 const snapshot=JSON.parse(git('show',`${candidate}:${files[1]}`));
 assert.deepEqual(snapshot.projects.map(p=>p.name),expected);
 assert.deepEqual(rows(html),expected);
 assert.deepEqual(snapshot.projects.filter(p=>p.archived).map(p=>p.name),['NEBULA-V2']);
 assert.match(html,/data-repo="aqua" data-pushed="2026-12-19T12:00:00Z">pushed 2026-12-19/);
 assert.ok(!/data-repo="goattech-launcher"/.test(html));
 assert.equal(html.match(/id="latest" data-pushed="([^\"]+)"/)[1],snapshot.projects[0].pushed_at);
});

test('known incomplete/unavailable inventory inputs fail before either generated file changes',async t=>{
 for(const [label,records,options,message] of [
  ['pagination',inventory,{link:'<https://api.github.com/?page=2>; rel="next"'},/needs pagination/],
  ['missing featured',inventory.filter(r=>r.name!=='tally'),{},/Missing featured push timestamps/],
  ['empty',[],{},/empty project inventory/],
  ['failed HTTP',[],{status:503},/inventory failed: 503/],
 ])await t.test(label,t=>{
  const {result,before,after}=run(t,records,options);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,message);
  assert.deepEqual(after,before);
 });
});

const withoutStrata=inventory.filter(r=>r.name!=='Strata');
const decision=(base,repo='GoatTech-42/Strata')=>({base,removals:[{repo,reason:'Example reviewed removal',reference:'fixture-decision-1'}]});

test('silent truncation dropping an ordinary repo fails closed even with a replacement',async t=>{
 for(const records of [withoutStrata,[...withoutStrata,dummy('different-project')]])await t.test(`${records.length} input records`,t=>{
  const {result,before,after,base,git}=run(t,records);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/GoatTech-42\/Strata/i);
  assert.equal(result.stdout,'');
  assert.equal(git('rev-parse','HEAD').trim(),base);
  assert.deepEqual(after,before);
 });
});

test('only an exact base-bound removal decision produces a candidate and is retained in it',async t=>{
 for(const [label,record] of [['wrong baseline',()=>decision('0'.repeat(40))],['wrong identity',base=>decision(base,'GoatTech-42/OneLauncher')],['stale approval',base=>({...decision(base),removals:[...decision(base).removals,...decision(base,'GoatTech-42/OneLauncher').removals]})]])await t.test(label,t=>{
  const {result,before,after}=run(t,withoutStrata,{decision:record});
  assert.notEqual(result.status,0);
  assert.equal(result.stdout,'');
  assert.deepEqual(after,before);
 });
 const {result,before,after,git}=run(t,withoutStrata,{decision});
 assert.equal(result.status,0,result.stderr);
 const commit=JSON.parse(result.stdout).commit;
 const want=expected.filter(name=>name!=='Strata');
 assert.deepEqual(rows(git('show',`${commit}:${files[0]}`)),want);
 assert.deepEqual(JSON.parse(git('show',`${commit}:${files[1]}`)).projects.map(r=>r.name),want);
 assert.match(git('show','-s','--format=%B',commit),/fixture-decision-1/);
 assert.deepEqual(after,before);
});

test('a corrupt last known good HTML and JSON pair cannot seed a candidate',t=>{
 const {result,before,after}=run(t,inventory,{alter:dir=>{
  const path=join(dir,files[0]);
  writeFileSync(path,readFileSync(path,'utf8').replace('class="mrow" href="https://github.com/GoatTech-42/Strata"','class="mrow" href="https://github.com/GoatTech-42/not-strata"'));
 }});
 assert.notEqual(result.status,0);
 assert.match(result.stderr,/saved catalog/i);
 assert.deepEqual(after,before);
});
