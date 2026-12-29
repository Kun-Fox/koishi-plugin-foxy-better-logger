import { icons, send } from '@koishijs/client';
import { h, ref, onMounted, onBeforeUnmount, onActivated, onDeactivated, resolveComponent } from 'vue';

icons.register('foxy-logbook', { render: () => h('svg', { viewBox:'0 0 24 24', fill:'none', stroke:'currentColor', 'stroke-width':1.8, 'stroke-linecap':'round', 'stroke-linejoin':'round' },
  [h('path',{d:'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7 8l3 3-3 3m5 1h5'})]) })
const levels = { debug:'DEBUG', info:'INFO', success:'SUCCESS', warn:'WARN', error:'ERROR' }
const date = ts => new Date(ts).toLocaleString('sv-SE', { hour12:false })
const page = {
  name: 'FoxyLogger',
  setup() {
    const Layout = resolveComponent('k-layout')
    const result = ref({ rows: [] }), live = ref(true), busy = ref(false), error = ref('')
    const term = ref(''), source = ref(''), level = ref(''), quiet = ref(true)
    const from = ref(''), to = ref(''), opened = ref(null), detail = ref(''), updated = ref('')
    const history = ref([null]), list = ref(null)
    let active = false, timer, debounce, seq = 0
    function pause() { live.value = false }
    function reset() { history.value = [null]; opened.value = null }
    async function load(auto = false) {
      if (auto && (!live.value || busy.value || document.hidden || !active)) return
      const id = ++seq
      busy.value = true
      try {
        const start = Date.parse(from.value) || 0
        const end = to.value ? Date.parse(to.value) + 59999 : null
        if (end && start > end) { error.value = '起始时间晚于结束时间'; return }
        const data = await send('foxy-logger/query', { term:term.value, source:source.value, level:level.value,
          stamp:auto ? result.value.stamp : undefined, quiet:quiet.value, from:start, to:end, cursor:history.value.at(-1) })
        if (id !== seq || (auto && !live.value)) return
        if (!data.unchanged) result.value = data
        if (!auto && list.value) list.value.scrollTop = 0
        updated.value = date(Date.now()).slice(11)
        error.value = ''
      } catch {
        if (id === seq) error.value = '读取失败，请检查日志目录、控制台连接和访问权限。'
      } finally { if (id === seq) busy.value = false }
    }
    function search(delay = 0) {
      clearTimeout(debounce)
      seq++
      busy.value = true
      reset()
      if (to.value) pause()
      debounce = setTimeout(() => load(), delay)
    }
    function flip(back) {
      pause()
      opened.value = null
      if (back) history.value.pop()
      else history.value.push(result.value.next)
      load()
    }
    async function expand(r) {
      if (opened.value === r) { opened.value = null; return }
      pause()
      opened.value = r
      detail.value = r.preview
      if (!r.long) return
      detail.value = '读取中…'
      try {
        const text = await send('foxy-logger/detail', {file:r.file,line:r.line,timestamp:r.timestamp})
        if (opened.value === r) detail.value = text + (r.size > text.length ? '\n… 已达到显示上限' : '')
      } catch { if (opened.value === r) detail.value = '记录已轮换或不可用，请刷新。' }
    }
    function start() {
      if (active) return
      active = true
      if (live.value) load()
      timer = setInterval(() => load(true), 3000)
    }
    function stop() { active = false; clearInterval(timer); clearTimeout(debounce); seq++; busy.value = false }
    onMounted(start); onActivated(start); onDeactivated(stop); onBeforeUnmount(stop)
    const button = (label, fn, disabled = false, cls = '') => h('button',{type:'button',class:cls,disabled,onClick:fn},label)
    const field = (v, label, type='search') => h('input', { type, value:v.value, placeholder:label, title:label, 'aria-label':label,
      onInput:e => { v.value = e.target.value; search(360) } })
    const row = r => h('div',{ class:['fl-row',opened.value===r && 'is-open'], key:r.file+':'+r.line },[
      h('button',{class:'fl-line',type:'button',onClick:()=>expand(r),'aria-expanded':opened.value===r},[
        h('time',{title:date(r.timestamp)},date(r.timestamp).slice(5)),
        h('span',{class:'fl-level fl-'+r.type},levels[r.type] || r.type),
        h('strong',{title:r.name},r.name),
        h('span',{class:'fl-text'},r.preview+(r.long?'…':'')),
        h('span',opened.value===r?'−':'+')
      ]),
      opened.value===r && h('div',{class:'fl-detail'},[
        h('small',date(r.timestamp)+' · '+r.name+' · '+r.file+' · 第 '+(r.line+1)+' 行'),
        h('pre',detail.value)
      ])
    ])
    return () => h(Layout,null,{default:()=>h('section',{class:'fl-root'},[
      h('header',[
        h('b','日志流'),
        h('span',{class:live.value?'fl-on':''},live.value?'● 实时 · 3 秒':'Ⅱ 已暂停'),
        h('div',{class:'fl-fill'}),
        button('刷新',()=>{reset();load()},busy.value),
        button(live.value?'暂停':'回到实时',()=>{ if(live.value) pause(); else {to.value='';reset();live.value=true;load()} },false,'fl-primary')
      ]),
      h('div',{class:'fl-filters'},[
        field(term,'搜索日志内容'),field(source,'插件名，如 foxy-memory'),
        h('select',{value:level.value,'aria-label':'日志级别',onChange:e=>{level.value=e.target.value;search()}},
          Object.entries({'':'全部级别',...levels}).map(([v,t])=>h('option',{value:v},t))),
        h('label',[h('input',{type:'checkbox',checked:quiet.value,onChange:e=>{quiet.value=e.target.checked;search()}}),'隐藏 SQL 调试和心跳']),
        button('重置',()=>{term.value=source.value=level.value=from.value=to.value='';quiet.value=true;search()})
      ]),
      h('div',{class:'fl-time'},[h('span','时间范围'),field(from,'开始时间','datetime-local'),h('span','至'),field(to,'结束时间','datetime-local')]),
      error.value && h('div',{class:'fl-error'},error.value),
      h('div',{class:'fl-body',ref:list,onScroll:e=>{if(e.target.scrollTop>25)pause()}},[
        ...result.value.rows.map(row),
        !result.value.rows.length && h('div',{class:'fl-empty'},busy.value?'正在读取…':result.value.next?'这批日志没有匹配项，可继续查看更早记录。':'没有匹配的日志')
      ]),
      h('footer',[
        h('span','本页 '+result.value.rows.length+' 条 · 已过滤 '+(result.value.hidden||0)+' 条'+(result.value.skipped?' · 跳过异常 '+result.value.skipped+' 项':'')+(updated.value?' · '+updated.value+' 更新':'')),
        h('div',{class:'fl-fill'}),
        button('较新',()=>flip(true),busy.value||history.value.length<2),
        h('span','第 '+history.value.length+' 页'),
        button('更早',()=>flip(false),busy.value||!result.value.next)
      ])
    ])})
  }
}
export default function apply(ctx) {
  ctx.page({ name:'Foxy Logger', path:'/foxy-logger', icon:'foxy-logbook', component:page, order:499, authority:4 })
}
