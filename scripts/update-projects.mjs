import {execFileSync} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
import {selectProjects, renderRows} from '../goattech/catalog.mjs';

const {values:{decision}}=parseArgs({options:{decision:{type:'string'}}});
const root=new URL('../',import.meta.url);
const git=(args,options={})=>execFileSync('git',['--no-replace-objects',...args],{cwd:root,encoding:'utf8',...options});
const base=git(['rev-parse','--verify','HEAD^{commit}']).trim();
const htmlPath='goattech/index.html', jsonPath='goattech/projects.json';
const marker=/<!-- catalog:start -->[\s\S]*?<!-- catalog:end -->/;
const savedHtml=git(['show',`${base}:${htmlPath}`]);
const savedJson=git(['show',`${base}:${jsonPath}`]);

function validatePair(html,json,label){
 const {projects,checked_at}=JSON.parse(json);
 const block=html.match(marker)?.[0];
 if(!block || (html.match(/<!-- catalog:start -->/g)||[]).length!==1 || (html.match(/<!-- catalog:end -->/g)||[]).length!==1)
  throw new Error(`${label}: expected exactly one catalog marker pair`);
 if(!Array.isArray(projects)||!projects.length||!Number.isFinite(Date.parse(checked_at)))
  throw new Error(`${label}: missing valid project snapshot`);
 const ids=new Set();
 const links=projects.map(({name,full_name,html_url})=>{
  if(typeof name!=='string'||!/^[A-Za-z0-9_.-]+$/.test(name)||full_name!==`GoatTech-42/${name}`||html_url!==`https://github.com/${full_name}`)
   throw new Error(`${label}: invalid project identity`);
  const id=full_name.toLowerCase();
  if(ids.has(id))throw new Error(`${label}: duplicate project identity ${full_name}`);
  ids.add(id);
  return html_url;
 });
 const rendered=[...block.matchAll(/<a class="mrow" href="([^"<>]+)"/g)].map(m=>m[1]);
 if(JSON.stringify(links)!==JSON.stringify(rendered))throw new Error(`${label}: HTML and JSON disagree on project links or order`);
 return projects;
}

const savedProjects=validatePair(savedHtml,savedJson,'Saved catalog');
const response=await fetch('https://api.github.com/users/GoatTech-42/repos?per_page=100&sort=pushed&type=owner',{headers:{'User-Agent':'GoatTech-homepage'}});
if(!response.ok)throw new Error(`GitHub inventory failed: ${response.status}`);
if(response.headers.get('link')?.includes('rel="next"'))throw new Error('Inventory needs pagination before refresh');
const repos=await response.json();
if(!Array.isArray(repos)||repos.some(repo=>!repo||typeof repo!=='object'))throw new Error('Invalid GitHub inventory');
const projects=selectProjects(repos);
if(!projects.length)throw new Error('Refusing an empty project inventory');

const incoming=new Set(projects.map(repo=>repo.full_name.toLowerCase()));
const removals=savedProjects.map(repo=>repo.full_name).filter(id=>!incoming.has(id.toLowerCase()));
let records=[];
if(decision){
 const record=JSON.parse(await readFile(decision,'utf8'));
 if(record?.base!==base || !Array.isArray(record.removals) || !removals.length)
  throw new Error('Removal decision must match this exact catalog base and a nonempty removal set');
 const pending=new Set(removals.map(id=>id.toLowerCase()));
 records=record.removals.map(entry=>{
  const {repo,reason,reference}=entry??{};
  if(![repo,reason,reference].every(value=>typeof value==='string'&&value.trim())||!pending.delete(repo.toLowerCase()))
   throw new Error('Removal decision must name each removed repository exactly once with a reason and approval reference');
  return {repo,reason,reference};
 });
 if(pending.size)throw new Error(`Missing removal decisions: ${[...pending].join(', ')}`);
}else if(removals.length){
 throw new Error(`Saved catalog projects would be removed without a decision: ${removals.join(', ')}`);
}

// Refresh only projects still featured in the actual homepage markup.
const featuredPattern=/(<span data-repo="([a-z0-9-]+)" data-pushed=")[^"]+(">)[^<]*/g;
const featuredMarkers=[...savedHtml.matchAll(/<span data-repo="([a-z0-9-]+)" data-pushed="[^"]+">/g)].map(m=>m[1]);
const featuredNames=new Set(featuredMarkers);
const featured=new Map();
for(const repo of repos){
 if(!featuredNames.has(repo.name)||repo.private!==false||repo.full_name!==`GoatTech-42/${repo.name}`)continue;
 if(featured.has(repo.name)||!Number.isFinite(Date.parse(repo.pushed_at)))throw new Error('Invalid or duplicate featured push timestamp');
 featured.set(repo.name,repo.pushed_at);
}
if(!featuredNames.size||featuredMarkers.length!==featuredNames.size||featured.size!==featuredNames.size)
 throw new Error('Missing featured push timestamps or duplicate markers');
const latestMarker=/(<b id="latest" data-pushed=")[^"]+(">)[^<]*/g;
if([...savedHtml.matchAll(latestMarker)].length!==1)throw new Error('Expected exactly one latest push timestamp marker');
const latest=[...featured.values(),...projects.map(r=>r.pushed_at)].sort((a,b)=>Date.parse(a)-Date.parse(b)).at(-1);
const html=savedHtml
 .replace(featuredPattern,(_,before,name,after)=>`${before}${featured.get(name)}${after}pushed ${featured.get(name).slice(0,10)}`)
 .replace(latestMarker,(_,before,after)=>`${before}${latest}${after}${latest.slice(0,10)}`)
 .replace(marker,()=>`<!-- catalog:start -->\n${renderRows(projects)}\n<!-- catalog:end -->`);
const json=JSON.stringify({checked_at:new Date().toISOString(),projects:projects.map(({name,full_name,html_url,description,language,pushed_at,private:priv,archived,size,fork})=>({name,full_name,html_url,description,language,pushed_at,private:priv,archived,size,fork}))},null,2)+'\n';
validatePair(html,json,'Generated catalog');

// Prepare one immutable candidate revision, never write either live file or move a ref.
const dir=await mkdtemp(join(tmpdir(),'goattech-catalog-index-'));
try{
 const env={...process.env,GIT_INDEX_FILE:join(dir,'index')};
 git(['read-tree',base],{env});
 for(const [path,content] of [[htmlPath,html],[jsonPath,json]]){
  const oid=git(['hash-object','-w','--stdin','--no-filters'],{input:content}).trim();
  git(['update-index','--cacheinfo',`100644,${oid},${path}`],{env});
 }
 const tree=git(['write-tree'],{env}).trim();
 const stagedHtml=git(['show',`${tree}:${htmlPath}`]);
 const stagedJson=git(['show',`${tree}:${jsonPath}`]);
 if(stagedHtml!==html||stagedJson!==json)throw new Error('Staged catalog bytes differ from generated catalog');
 validatePair(stagedHtml,stagedJson,'Staged catalog');
 if(git(['rev-parse','--verify','HEAD^{commit}']).trim()!==base)throw new Error('Catalog base moved during refresh; retry on the reviewed base');
 const note=records.length?`\n\nRecorded removal decisions:\n${JSON.stringify({base,removals:records},null,2)}`:'';
 const commit=git(['-c','commit.gpgSign=false','commit-tree',tree,'-p',base],{input:`goattech.us: refresh saved project catalog${note}\n`}).trim();
 console.log(JSON.stringify({base,commit,projects:projects.length,removals}));
}finally{
 await rm(dir,{force:true,recursive:true});
}
