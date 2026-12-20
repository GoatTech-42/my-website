import {selectProjects,renderRows,arrow} from './catalog.mjs';
document.querySelectorAll('.plate h2 a').forEach(a=>a.insertAdjacentHTML('beforeend',arrow));
// Compare repository identities, not row counts. GitHub names are case-insensitive.
function catalogIds(links) {
  const ids=new Set();
  for(const link of links) {
    const match=/^https:\/\/github\.com\/(GoatTech-42\/[A-Za-z0-9_.-]+)$/i.exec(link);
    const id=match?.[1].toLowerCase();
    if(!id || ids.has(id))throw new Error('Invalid or duplicate project identity');
    ids.add(id);
  }
  return ids;
}
// Keep the generated list unless GitHub still includes every saved project.
// A reviewed change to the saved list is required for intentional removals.
try {
  const list=document.querySelector('#more .mlist');
  const saved=catalogIds([...list.querySelectorAll('a.mrow')].map(a=>a.getAttribute('href')));
  if(!saved.size)throw new Error('Empty saved catalog');
  const response=await fetch('https://api.github.com/users/GoatTech-42/repos?per_page=100&sort=pushed&type=owner');
  if(!response.ok)throw new Error(`GitHub ${response.status}`);
  if(response.headers.get('link')?.includes('rel="next"'))throw new Error('Inventory needs pagination');
  const projects=selectProjects(await response.json());
  if(!projects.length)throw new Error('Empty public inventory');
  const incoming=catalogIds(projects.map(repo=>repo.html_url));
  if([...saved].some(id=>!incoming.has(id)))throw new Error('Live inventory is missing a saved project');
  list.innerHTML=renderRows(projects);
} catch(error) {
  console.info('Showing saved project list:',error.message);
}
