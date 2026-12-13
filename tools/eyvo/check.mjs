import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
const root = fileURLToPath(new URL('../../backend/src', import.meta.url))
if (!fs.existsSync(root)) {
  console.error('backend/src ausente. Arquitetura ainda não verificada.')
  process.exit(2)
}
const packages = new Set('user auth glucose insulin therapy nutrition clinical_engine simulator guardian caregiver report community education sync notification audit'.split(' '))
const layers = new Set('endpoints controllers services repositories schemas models ports types enums mappers policies events handlers errors utils adapters'.split(' '))
const names = {services:'service', repositories:'repository', schemas:'schema'}
const files = new Set()
function walk(dir) {
  for (const item of fs.readdirSync(dir,{withFileTypes:true})) {
    const dest = path.join(dir,item.name)
    if(item.isDirectory()) walk(dest)
    else if(item.isFile() && item.name.endsWith('.ts') && !item.name.endsWith('.test.ts'))
      files.add(path.relative(root,dest).split(path.sep).join('/'))
  }
}
walk(root)
if(!files.size){console.error('Nenhum fonte TypeScript de produção.');process.exit(2)}
const snake=/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/
for(const f of files){
  const fail = message => { console.error('backend/src/'+f+' — '+message);process.exitCode=1 }
  const parts=f.split('/')
  const [area,p,layer]=parts
  const base=parts.at(-1).replace(/(?:\.d)?\.ts$/,'')
  if(!snake.test(base)||parts.slice(0,-1).some(s=>!snake.test(s))) fail('use snake_case')
  if(parts.length===1?!['app.ts','server.ts','worker.ts'].includes(f):!['infra','shared','bootstrap','packages'].includes(area)) fail('raiz inválida')
  if(area==='packages'){
    if(!packages.has(p))fail('contexto fora do ADR-003')
    if(parts.length===3){
      if(![p+'_public.ts',p+'_module.ts'].includes(layer))fail('arquivo inesperado na raiz do package')
    }else if(parts.length<4||!layers.has(layer))fail('camada inválida')
    if(['controllers','endpoints'].includes(layer)){
      if(f!=='packages/'+p+'/'+layer+'/'+p+'_'+layer.slice(0,-1)+'.ts')fail('nome ou localização do adaptador HTTP')
      for(const a of ['controller','endpoint'])if(!files.has('packages/'+p+'/'+a+'s/'+p+'_'+a+'.ts')) fail('falta '+p+'_'+a+'.ts')
    }
    if(Object.hasOwn(names,layer)&&(!base.endsWith('_'+names[layer])||base.split('_').length<3||/_(list|get)_/.test(base))) fail('use entidade_acao_'+names[layer]+'.ts com verbos do guia')
  }
  const source=fs.readFileSync(path.join(root,f),'utf8')
  for(const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)){
    const spec=match[1]
    const pure=area==='packages'&&['services','models','policies','ports'].includes(layer)
    const report=why=>fail('linha '+source.slice(0,match.index).split('\n').length+' '+why+' → '+spec)
    if((pure||area==='shared')&&/^(express|@prisma|prisma|bullmq|ioredis|redis|pg)(\/|$)/.test(spec))report('dependência tecnológica')
    if(!spec.startsWith('.'))continue
    const to=path.posix.join(path.posix.dirname(f),spec).replace(/\.[jt]s$/,'')
    const [target,other,dest]=to.split('/')
    // Prisma gera o cliente fora de src. Só o adaptador de banco consome essa entrada.
    if(area==='infra' && p==='database' && to==='../generated/prisma/client')continue
    if(target==='..')report('fora de src')
    if(area==='shared'&&target!=='shared')report('shared deve ser independente')
    if(area==='infra'&&!['shared','infra'].includes(target))report('infra depende apenas de shared e infra')
    if(area==='packages'&&['bootstrap','app','server','worker'].includes(target))report('composição invertida')
    if(target==='packages'&&area!=='bootstrap'&&(area!=='packages'||p!==other)&&to!=='packages/'+other+'/'+other+'_public')report('use contrato público')
    if(pure&&(target==='infra'||(target==='packages'&&p===other&&['adapters','repositories','controllers','endpoints',p+'_module'].includes(dest))))report('dependência concreta')
  }
}
if(!process.exitCode)console.log(files.size,'arquivos passaram nas verificações locais. Confira também o grafo com dependency-cruiser.')
