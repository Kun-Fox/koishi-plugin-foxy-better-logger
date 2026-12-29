const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const {reader} = require('../lib')

test('分卷、过滤、分页、日志轮换及只读边界',async t=>{
  const root = await fs.mkdtemp(path.join(__dirname, 'logs-'))
  const file = '2026-01-02-10.log'
  const write = (f,lines)=>fs.writeFile(path.join(root,f),lines.map(x=>JSON.stringify(x)).join('\n')+'\n')
  const rec = n=>({name:'demo',timestamp:Date.UTC(2026,0,2)+n,type:'info',content:'test'+n})
  const data = Array.from({length:105},(_,i)=>rec(i))
  const earlier = '2026-01-02-9.log'
  t.after(async()=>{
    for(const f of [file,earlier])await fs.unlink(path.join(root,f))
    await fs.rmdir(root)
  })
  await write(earlier,data.slice(0,3))
  await write(file,[...data.slice(3),{...rec(106),type:'debug',name:'sqlite'},
    {...rec(107),type:'debug',name:'onebot',content:'heartbeat'},
    {...rec(108),content:'长'.repeat(300)+' token=hidden'}])
  const api=reader(root)
  const a=await api.query()
  assert.equal(a.rows.length,100)
  assert.equal(a.hidden,2)
  assert.equal(a.rows[0].preview.length,240)
  assert.equal((await api.query({stamp:a.stamp})).unchanged,true)
  assert.equal((await api.detail(a.rows[0])).includes('hidden'),false)
  const b=await api.query({cursor:a.next})
  assert.deepEqual(b.rows.map(x=>x.preview),['test5','test4','test3','test2','test1','test0'])
  assert.equal((await api.query({quiet:false,level:'debug'})).rows.length,2)
  assert.equal((await api.query({term:'TEST',source:'dem',from:rec(4).timestamp,to:rec(5).timestamp})).rows.length,2)
  await assert.rejects(api.detail({...a.rows[0],file:'../'+file}))
  assert.equal((await api.query({depth:1})).rows.length,0)
  assert.equal((await api.query({depth:2,quiet:false})).rows.some(x=>x.type==='debug'),false)
  const copied = await api.copy([b.rows.at(-1),a.rows[0]])
  assert.match(copied,/test0\n.*长{300}/)
  assert.ok(!copied.includes('hidden'))
  await assert.rejects(api.copy(Array(101).fill(a.rows[0])))
  await assert.rejects(api.copy([{...a.rows[0],file:'../'+file}]))
  await write(file,[rec(110)])
  await assert.rejects(api.detail(a.rows[0]))
  assert.equal((await api.query({stamp:a.stamp})).rows.length,4)
})

test('控制台可以重写 Vue 和 Koishi 的导入路径',async()=>{
  const js=await fs.readFile(path.join(__dirname,'../dist/index.js'),'utf8')
  assert.equal(js.match(/^import .* from '[^']+';$/gm)?.length,2)
})

test('记录等级只在确认调用后变化，卸载恢复，接口要求权限 4',()=>{
  const { Logger }=require('koishi')
  const before=Logger.levels.base
  const api={}
  let dispose
  require('../lib').apply({baseDir:__dirname,on:(event,fn)=>{dispose=fn},console:{
    addEntry(){},addListener(k,fn,options){assert.equal(options.authority,4);api[k]=fn}
  }},{root:'logs'})
  const level=api['foxy-better-logger/level']
  assert.equal(level(),before)
  assert.throws(()=>level(9))
  for(const n of [0,1,2,3])assert.equal(level(n),n)
  assert.equal(level('reset'),before)
  level(1)
  dispose()
  assert.equal(Logger.levels.base,before)
})
