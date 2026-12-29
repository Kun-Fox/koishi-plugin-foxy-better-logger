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
  await write(file,[rec(110)])
  await assert.rejects(api.detail(a.rows[0]))
  assert.equal((await api.query({stamp:a.stamp})).rows.length,4)
})

test('控制台可以重写 Vue 和 Koishi 的导入路径',async()=>{
  const js=await fs.readFile(path.join(__dirname,'../dist/index.js'),'utf8')
  assert.equal(js.match(/^import .* from '[^']+';$/gm)?.length,2)
})
