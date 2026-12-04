const $ = (selector) => document.querySelector(selector);
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const fmt = (value) =>
  Number.isFinite(value) ? value.toLocaleString('zh-CN', { maximumSignificantDigits: 8 }) : '—';
const num = (value) => (typeof value === 'number' ? fmt(value) : esc(value));
const own = (obj, key) => Object.hasOwn(obj, key);
const clone = (snapshot) => ({ version: 1, values: { ...snapshot.values } });
const $main = $('#main');
const navItems = [
  ['work', '▤', '参数工作台'],
  ['roster', '♧', '精灵档案'],
  ['map', '▧', '地图预览'],
  ['history', '↶', '版本记录'],
];
const frequent = [
  'MOTOR.walk',
  'MOTOR.run',
  'MOTOR.jump',
  'MOTOR.gravity',
  'FOLLOW.slot',
  'CAMERA.fov',
  'COMBAT.critChance',
  'WEAPON_BASE.chain.cd',
  'REWARDS.rockChance',
  'REWARDS.berry',
  'REWARDS.cageBase',
  'REWARDS.rockMin',
  'BOSS.deadline',
  'ENEMIES.cap',
  'AUDIO.volumes.music',
  'MINIMAP.range',
];
const nav = {
  page: 'work',
  group: '',
  tab: 'common',
  search: '',
  index: 0,
  key: 'MOTOR.jump',
  no: 174,
  role: 'COMPANION',
};
const labels = { restart: '新一局生效', regenerate: '重新生成地图', reference: '仅供参考' };
let catalog,
  model,
  fields,
  byKey,
  groups,
  defaultValues = {},
  draftValues = {},
  generation,
  inputPending = false,
  busy = false;
let editSequence = 0,
  editTimer,
  noticeTimer;
const dialog = $('#dialog');
function notice(message) {
  $('#notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    $('#notice').textContent = '';
  }, 5000);
}
async function api(path, method = 'GET', data) {
  const response = await fetch('/api/balance/' + path, {
    method,
    cache: 'no-store',
    headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined,
  });
  const output = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(output.errors?.join('；') || output.error || '请求失败 ' + response.status);
    error.status = response.status;
    throw error;
  }
  return output;
}
const revisionLabel = (revision) => (Number.isInteger(revision) ? 'v' + revision : String(revision ?? '—'));
const project = () => model.published.snapshot;
const draft = () => model.draft.snapshot;
function differentKeys(a = draft(), b = project()) {
  return [...new Set([...Object.keys(a.values), ...Object.keys(b.values)])].filter(
    (k) => a.values[k] !== b.values[k] || own(a.values, k) !== own(b.values, k),
  );
}
function spriteFor(key) {
  return catalog.companions.find((s) => s.no === Number(key.split('.')[1]));
}
function fieldValue(field, snapshot, effective = {}) {
  if (own(snapshot.values, field.key)) return snapshot.values[field.key];
  if (own(effective, field.key)) return effective[field.key];
  if (field.key.startsWith('COMPANION.')) {
    const template = 'WEAPON_BASE.' + spriteFor(field.key)?.archetype + '.' + field.key.split('.')[2];
    if (own(snapshot.values, template)) return snapshot.values[template];
  }
  return field.default;
}
function iconFor(key) {
  const base = key.split('.')[0];
  if (['MOTOR', 'FOLLOW', 'ACTOR', 'FREE_SPOT', 'PAD'].includes(base)) return '↗';
  if (/WEAPON|COMBAT|ULTIMATE|COMPANION|DAMAGE/.test(base)) return 'ϟ';
  if (/ENEM|WILD|BOSS/.test(base)) return '◎';
  if (/REWARD|ITEM|BLESS|XP|SITES/.test(base)) return '◇';
  if (/AUDIO|SFX/.test(base)) return '♫';
  if (/TERRAIN|FOREST/.test(base)) return '▧';
  return '▦';
}
function stats() {
  const data = [
    ['▤', '可调参数', fields.filter((f) => f.status === 'editable').length],
    ['◫', '待定稿改动', differentKeys().length],
    ['↶', '项目版本', revisionLabel(model.published.revision)],
  ];
  return `<div class="stats">${data
    .map(
      ([icon, label, value]) =>
        `<div class="stat"><span class="stat-symbol" aria-hidden="true">${icon}</span><div><small>${label}</small><strong>${num(value)}</strong></div></div>`,
    )
    .join('')}</div>`;
}
function button(action, label, style = '', extra = '') {
  return `<button type="button" class="btn ${style}" data-action="${action}" ${extra}>${label}</button>`;
}
function heading(title, subtitle) {
  return `<div class="heading"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div><div class="actions">${button('play', '▷&nbsp; 对照试玩')}${button('review', '审阅与定稿', 'primary')}</div></div>`;
}
function drawNav() {
  $('#main-nav').innerHTML = navItems
    .map(
      ([id, icon, title]) =>
        `<button class="nav-btn ${nav.page === id && !nav.group ? 'active' : ''}" data-nav="${id}"><span class="nav-ico" aria-hidden="true">${icon}</span>${title}</button>`,
    )
    .join('');
  $('#categories').innerHTML = groups
    .map(
      ([name, key]) =>
        `<button class="nav-btn category-button ${nav.page === 'work' && nav.group === name ? 'active' : ''}" data-group="${esc(name)}"><span class="nav-ico" aria-hidden="true">${iconFor(key)}</span>${esc(name)}</button>`,
    )
    .join('');
  $('#crumb').textContent = nav.group || navItems.find(([id]) => id === nav.page)[2];
}
function rosterPanel() {
  const options = catalog.companions
    .map(
      (c) =>
        `<option value="${c.no}" ${c.no === nav.no ? 'selected' : ''}>${esc(c.no + ' · ' + c.name + '（' + c.element + '）')}</option>`,
    )
    .join('');
  return `<div class="card roster body-pad"><div class="row-between"><select id="sprite" aria-label="选择精灵">${options}</select><div class="tabs" aria-label="精灵身份">${[
    ['COMPANION', '出战搭档'],
    ['WILD', '作为野怪'],
    ['CLIP', '角色动画'],
  ]
    .map(
      ([key, label]) =>
        `<button type="button" class="tab" data-role="${key}" aria-pressed="${key === nav.role}">${label}</button>`,
    )
    .join('')}</div></div></div>`;
}
function searchText(field) {
  let text = [
    field.key,
    field.label,
    field.category,
    field.scope,
    field.effect,
    ...(field.aliases || []),
  ].join(' ');
  if (/^(COMPANION|WILD|CLIP)\./.test(field.key)) text += ' ' + (spriteFor(field.key)?.name || '');
  if (['MOTOR.jump', 'MOTOR.gravity'].includes(field.key)) text += ' 跳跃高度 跳高 起跳速度';
  if (['REWARDS.cageBase', 'REWARDS.cagePerStage', 'REWARDS.stage'].includes(field.key))
    text += ' 开笼费用 开笼金币';
  return text.toLowerCase();
}
function listFields() {
  const query = nav.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let result = fields;
  if (nav.page === 'roster') result = result.filter((f) => f.key.startsWith(nav.role + '.' + nav.no + '.'));
  else if (nav.group) result = result.filter((f) => f.category === nav.group);
  if (nav.tab === 'changed') {
    const keys = new Set(differentKeys());
    result = result.filter((f) => keys.has(f.key));
  } else if (nav.tab === 'common' && !query.length && nav.page === 'work' && !nav.group) {
    result = frequent.map((k) => byKey.get(k)).filter(Boolean);
  }
  if (query.length) result = result.filter((f) => query.every((q) => f.searchable.includes(q)));
  return result;
}
const pageSize = 10;
function tableContent() {
  const all = listFields(),
    pages = Math.max(1, Math.ceil(all.length / pageSize));
  nav.index = Math.max(0, Math.min(nav.index, pages - 1));
  const rows = all.slice(nav.index * pageSize, (nav.index + 1) * pageSize);
  const changed = new Set(differentKeys());
  return `<div class="column-labels"><span>参数名称</span><span>项目默认</span><span>草稿值</span></div>${
    rows.length
      ? rows
          .map((f) => {
            const a = fieldValue(f, project(), defaultValues),
              b = fieldValue(f, draft(), draftValues);
            const tone = iconFor(f.key) === '◇' ? 'tone-sand' : iconFor(f.key) === '◎' ? 'tone-blue' : '';
            return `<button class="param-row" type="button" data-key="${esc(f.key)}" aria-pressed="${f.key === nav.key}"><span class="row-name"><span class="row-symbol ${tone}" aria-hidden="true">${iconFor(f.key)}</span><span class="row-copy"><strong>${esc(f.label)}</strong><small>${esc(f.category)}${f.status === 'readonly' ? ' · 仅供参考' : ''}</small></span></span><span class="numeric">${fmt(a)}</span><span class="numeric ${changed.has(f.key) || a !== b ? 'changed' : ''}">${fmt(b)}</span></button>`;
          })
          .join('')
      : '<p class="empty">没有符合条件的参数</p>'
  }<div class="pager"><span class="meta">共 ${fmt(all.length)} 项 · ${nav.index + 1} / ${pages} 页</span><span class="actions">${button('prev', '上一页', '', 'aria-label="上一页" ' + (nav.index === 0 ? 'disabled' : ''))}${button('next', '下一页', '', 'aria-label="下一页" ' + (nav.index === pages - 1 ? 'disabled' : ''))}</span></div>`;
}
function catalogPanel() {
  const hasCommon = nav.page === 'work' && !nav.group;
  const tabs = [...(hasCommon ? [['common', '常用']] : []), ['all', '全部'], ['changed', '已改动']];
  return `<section class="card"><div class="catalog-head"><div class="row-between"><h2>${esc(nav.group || (nav.page === 'roster' ? '身份参数' : '参数目录'))}</h2></div><label class="search"><span aria-hidden="true">⌕</span><input id="search" type="search" aria-label="搜索参数" placeholder="搜索参数、精灵或玩法…" value="${esc(nav.search)}"><kbd>/</kbd></label><div class="tabs">${tabs
    .map(([v, l]) => `<button class="tab" data-tab="${v}" aria-pressed="${v === nav.tab}">${l}</button>`)
    .join('')}</div></div><div id="table">${tableContent()}</div></section>`;
}
function sharedNote(f) {
  const [, archetype, prop] = f.key.split('.');
  if (!f.key.startsWith('WEAPON_BASE.')) return '';
  const inherited = [],
    pinned = [];
  for (const c of catalog.companions.filter((c) => c.archetype === archetype)) {
    (own(draft().values, 'COMPANION.' + c.no + '.' + prop) ? pinned : inherited).push(c.name);
  }
  return `<div class="metric">继承此值的搭档（${inherited.length}）<br>${esc(inherited.join('、') || '无')}${pinned.length ? '<br>已单独设置：' + esc(pinned.join('、')) : ''}</div>`;
}
function affectedProfiles(field, before, after, snapshot) {
  const prefix = field.key.startsWith('ENEMIES.')
    ? 'WILD.'
    : field.key.startsWith('ACTOR.companion')
      ? 'CLIP.'
      : '';
  if (!prefix) return '';
  const changes = new Set();
  for (const [path, value] of Object.entries(after)) {
    if (path.startsWith(prefix) && value !== before[path]) changes.add(Number(path.split('.')[1]));
  }
  if (!changes.size) return '';
  const names = catalog.companions.filter((c) => changes.has(c.no)).map((c) => c.name);
  const pinned = new Set(
    Object.keys(snapshot.values)
      .filter((k) => k.startsWith(prefix))
      .map((k) => Number(k.split('.')[1])),
  );
  const overrides = catalog.companions.filter((c) => pinned.has(c.no)).map((c) => c.name);
  return `<details class="affected"><summary>最终数值发生变化的精灵（${names.length}）</summary><p>${esc(names.join('、'))}</p>${overrides.length ? `<p>有单独字段设置：${esc(overrides.join('、'))}</p>` : ''}</details>`;
}
function frequency(field, values) {
  if (!/^(WEAPON_BASE|COMPANION)\.[^.]+\.cd$/.test(field.key)) return '';
  const oldRate =
    1 / Math.max(defaultValues['WEAPON.cooldownFloor'], fieldValue(field, project(), defaultValues));
  const newRate = 1 / Math.max(values['WEAPON.cooldownFloor'], values[field.key]);
  if (![oldRate, newRate].every(Number.isFinite)) return '';
  const change = Math.round((newRate / oldRate - 1) * 1000) / 10;
  return `<div class="metric">无加成理论施放频率　<strong>${fmt(Number(newRate.toFixed(2)))}</strong> 次/秒${change ? '（' + (change > 0 ? '+' : '') + fmt(change) + '%）' : ''}<br>按有效冷却的倒数推算，假定持续有可用目标。</div>`;
}
function inspector() {
  const f = byKey.get(nav.key);
  if (!f) return '<aside class="card empty">选择一个参数查看详情</aside>';
  const editable = f.status === 'editable',
    v = fieldValue(f, draft(), draftValues),
    individual = /^(COMPANION|WILD|CLIP)\./.test(f.key);
  const inherited = individual && !own(draft().values, f.key);
  const state = inherited
    ? '继承公共规则'
    : individual
      ? '单独设置'
      : f.status === 'readonly'
        ? '仅供参考'
        : labels[f.apply] || '新一局生效';
  const related = (f.related || []).filter((k) => k !== f.key && byKey.has(k)).slice(0, 5);
  return `<aside class="card editor" id="inspector"><div class="editor-head"><div class="sub row-between"><span>${esc(f.category)}</span><span class="tag">${esc(state)}</span></div><h2>${esc(f.label)}</h2><div class="editor-key">${esc(f.key)}</div></div><div class="body-pad"><div class="edit-pair"><div><span class="field-label">项目默认${f.unit ? ' · ' + esc(f.unit) : ''}</span><div class="value-box mono">${fmt(fieldValue(f, project(), defaultValues))}</div></div><div><label for="number" class="field-label">草稿值${f.unit ? ' · ' + esc(f.unit) : ''}</label><input id="number" class="number-input mono" type="number" step="any" ${editable ? '' : 'readonly'} value="${esc(v)}"></div></div>${
    editable
      ? `<div class="edit-actions">${button('save', '保存到草稿', 'primary')}${button(
          'reset',
          individual ? '恢复继承' : '恢复初始值',
          'subtle',
          own(draft().values, f.key) ? '' : 'disabled',
        )}</div>`
      : ''
  }<div class="errors" id="input-errors" role="status"></div><div id="metrics"></div></div><section class="editor-section"><h3>会影响什么</h3><p>${esc(f.effect)}</p><p class="hint">${esc(f.scope)}</p>${sharedNote(f)}<div id="dependent-roster"></div>${f.condition ? `<p class="hint">${esc(f.condition)}</p>` : ''}<div class="risk-box"><strong>△ 调整风险</strong><p>${esc(f.risk)}</p></div></section><section class="editor-section"><h3>怎么验证</h3><p>${esc(f.verify)}</p>${
    related.length
      ? `<div class="related">${related
          .map((k) => `<button data-related="${esc(k)}">${esc(byKey.get(k).label)}</button>`)
          .join('')}</div>`
      : ''
  }<details class="source-note"><summary>参数来源与取值</summary><p>${esc(f.source)}</p><p>初始值 ${fmt(f.default)} ${esc(f.unit)}${editable ? '，可填范围 ' + fmt(f.min) + ' 至 ' + fmt(f.max) : ''}</p></details></section></aside>`;
}
function workspace() {
  const isRoster = nav.page === 'roster';
  return (
    heading(
      isRoster ? '精灵档案' : '参数工作台',
      isRoster ? '按精灵调整搭档技能、野怪数值和动画节奏。' : '调整关卡数值，查看影响与风险，进入森林验证。',
    ) +
    stats() +
    (isRoster ? rosterPanel() : '') +
    '<div class="content-grid">' +
    catalogPanel() +
    inspector() +
    '</div>'
  );
}
function firstField() {
  const list = listFields();
  nav.key = list.find((f) => f.key === nav.key)?.key || list[0]?.key || '';
}
function render() {
  inputPending = false;
  ++editSequence;
  drawNav();
  if (nav.page === 'map') $main.innerHTML = mapPage();
  else if (nav.page === 'history') $main.innerHTML = historyPage();
  else {
    $main.innerHTML = workspace();
    showMetrics();
  }
}
function historyPage() {
  return (
    heading('版本记录', '每次定稿和恢复都有记录，可将任一版本重新设为项目默认。') +
    '<section class="card">' +
    model.history
      .map(
        (h) =>
          `<div class="history-row"><div><strong>${esc(revisionLabel(h.revision))}</strong> ${h.revision === model.published.revision ? '<span class="tag">当前默认</span>' : ''}<small class="meta">${esc(formatTime(h.time))}</small></div>${button(
            'restore',
            '恢复此版',
            '',
            'data-revision="' +
              esc(h.revision) +
              '" ' +
              (h.revision === model.published.revision ? 'disabled' : ''),
          )}</div>`,
      )
      .join('') +
    '</section>'
  );
}
function formatTime(time) {
  if (!time) return '初始版本';
  const date = new Date(time);
  return Number.isNaN(+date) ? String(time) : date.toLocaleString('zh-CN', { hour12: false });
}
function mapReport(summary) {
  if (!summary) return '';
  const names = {
    seed: '地图种子',
    center: '截取中心',
    shift: '平移量',
    res: '网格分辨率',
    walkLimit: '可行走半径',
    props: '环境物件',
    reachable: '可达格数',
    total: '总格数',
    ratio: '可达比例',
    colliders: '碰撞体',
    ponds: '池塘',
    ramps: '补建坡道',
    connectivity: '连通性',
    reachableRatio: '可达比例',
    reachableFraction: '可达比例',
    reachableCells: '可达格数',
    walkableCells: '可行走格数',
    largestUnreachable: '最大不可达分量',
    areaRatio: '面积比',
    width: '可行走宽度（米）',
    walkable: '可行走格数',
    reachableBefore: '补坡前可达格数',
    reachablePercent: '可达比例（%）',
    completePonds: '完整池塘',
    largestRemaining: '最大剩余分量（格）',
    routeInside: '三条路线节点均在框内',
  };
  const lines = [];
  function visit(obj, depth) {
    if (!obj || typeof obj !== 'object' || depth > 2) return;
    for (const [k, v] of Object.entries(obj)) {
      if (Array.isArray(v)) {
        if (names[k])
          lines.push([
            names[k],
            v.every((x) => typeof x === 'number') && v.length <= 3 ? v.map(fmt).join('，') : String(v.length),
          ]);
      } else if (v && typeof v === 'object') visit(v, depth + 1);
      else if (names[k])
        lines.push([
          names[k],
          typeof v === 'number' ? fmt(v) : typeof v === 'boolean' ? (v ? '是' : '否') : String(v),
        ]);
    }
  }
  visit(summary, 0);
  return lines
    .map(
      ([k, v]) => `<div class="report-line"><span>${esc(k)}</span><span class="mono">${esc(v)}</span></div>`,
    )
    .join('');
}
function terrainKey() {
  return JSON.stringify(
    Object.entries(draft().values)
      .filter(([key]) => key.startsWith('TERRAIN.'))
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}
function mapPage() {
  const stale = generation && generation.terrain !== terrainKey();
  return (
    heading('地图预览', '对照项目地图与草稿地图，检查边界、池塘和坡道。') +
    '<div class="map-grid"><section class="card"><div class="body-pad"><h2>项目默认地图</h2></div><a href="/api/balance/map/default/preview.png?rev=' +
    encodeURIComponent(model.published.revision) +
    '" target="_blank" rel="noopener"><img alt="项目默认森林地图俯视图" src="/api/balance/map/default/preview.png?rev=' +
    encodeURIComponent(model.published.revision) +
    '"></a></section><section class="card"><div class="body-pad row-between"><h2>草稿地图</h2>' +
    button('map', '生成草稿预览', 'primary') +
    '</div>' +
    (generation
      ? `<a href="${esc(generation.previewUrl)}" target="_blank" rel="noopener"><img alt="草稿地图俯视图" src="${esc(generation.previewUrl)}"></a><div class="body-pad">${stale ? '<p class="errors">草稿已更新，请重新生成预览。</p>' : ''}${mapReport(generation.summary)}</div>`
      : '<p class="empty">从当前草稿生成俯视图和连通性结果。</p>') +
    '</section></div>'
  );
}
async function updateEffective() {
  const [base, edit] = await Promise.all([
    api('inspect', 'POST', { snapshot: project() }),
    api('inspect', 'POST', { snapshot: draft() }),
  ]);
  defaultValues = base.effective || base.resolved || base.values || {};
  draftValues = edit.effective || edit.resolved || edit.values || {};
}
function candidate(remove = false) {
  const f = byKey.get(nav.key),
    s = clone(draft()),
    value = $('#number')?.valueAsNumber;
  if (remove) delete s.values[f.key];
  else {
    if (!Number.isFinite(value)) throw Error('请输入有效数值。');
    if (typeof f.min === 'number' && value < f.min) throw Error('最小值为 ' + f.min + '。');
    if (typeof f.max === 'number' && value > f.max) throw Error('最大值为 ' + f.max + '。');
    if (!/^(COMPANION|WILD|CLIP)\./.test(f.key) && value === f.default) delete s.values[f.key];
    else s.values[f.key] = value;
  }
  return s;
}
async function showMetrics(edit = false) {
  const seq = ++editSequence,
    f = byKey.get(nav.key);
  if (!f || !$('#metrics')) return;
  try {
    const snapshot = edit ? candidate() : draft();
    const result = await api('inspect', 'POST', { snapshot });
    if (seq !== editSequence || !$('#metrics')) return;
    $('#input-errors').textContent = (result.errors || []).join('。');
    const metrics = (result.metrics || []).filter((m) => m.related?.includes(f.key));
    $('#metrics').innerHTML = metrics
      .slice(0, 5)
      .map(
        (m) =>
          `<div class="metric">${esc(m.label)}　<strong>${m.before === m.after ? num(m.after) : num(m.before) + ' → ' + num(m.after)}</strong> ${esc(m.unit)}<br>${esc(m.explanation)}</div>`,
      )
      .join('');
    if (result.ok && result.effective) {
      $('#metrics').insertAdjacentHTML('beforeend', frequency(f, result.effective));
      // Compare this field in isolation so unrelated edits do not appear in its affected list.
      if (f.key.startsWith('ENEMIES.') || f.key.startsWith('ACTOR.companion')) {
        const comparison = clone(snapshot);
        if (own(project().values, f.key)) comparison.values[f.key] = project().values[f.key];
        else delete comparison.values[f.key];
        const reference =
          JSON.stringify(comparison.values) === JSON.stringify(snapshot.values)
            ? result
            : await api('inspect', 'POST', { snapshot: comparison });
        if (seq === editSequence && reference.effective) {
          $('#dependent-roster').innerHTML = affectedProfiles(
            f,
            reference.effective,
            result.effective,
            snapshot,
          );
        }
      }
    }
  } catch (e) {
    if (seq === editSequence && $('#input-errors')) {
      $('#input-errors').textContent = e.message;
      $('#metrics').replaceChildren();
    }
  }
}
function openDialog(title, content, footer = '') {
  $('#dialog-body').innerHTML =
    `<div class="dialog-head"><h2>${esc(title)}</h2><button class="close icon-button" data-action="close" aria-label="关闭">×</button></div><div class="dialog-main">${content}</div>${footer ? `<div class="dialog-foot">${footer}</div>` : ''}`;
  if (!dialog.open) dialog.showModal();
}
function permitNavigation() {
  if (!inputPending) return true;
  if (!window.confirm('当前输入尚未保存到草稿。放弃这次输入？')) return false;
  clearTimeout(editTimer);
  if ($('#number') && byKey.has(nav.key))
    $('#number').value = fieldValue(byKey.get(nav.key), draft(), draftValues);
  inputPending = false;
  showMetrics();
  return true;
}
function go(page, group = '') {
  if (!permitNavigation()) return;
  Object.assign(nav, {
    page,
    group,
    index: 0,
    tab: page === 'work' && !group ? 'common' : 'all',
    search: '',
  });
  if (page === 'work' || page === 'roster') firstField();
  $('#sidebar').classList.remove('open');
  render();
}
function detail(key, scroll = false) {
  if (!permitNavigation()) return;
  nav.key = key;
  $('#table').innerHTML = tableContent();
  const old = $('#inspector');
  if (old) old.outerHTML = inspector();
  else render();
  showMetrics();
  if (scroll && matchMedia('(max-width:670px)').matches) $('#inspector')?.scrollIntoView({ block: 'start' });
}
async function act(name, buttonEl) {
  if (name === 'reload') {
    location.reload();
    return;
  }
  if (name === 'close') {
    dialog.close();
    return;
  }
  if (name === 'prev' || name === 'next') {
    nav.index += name === 'next' ? 1 : -1;
    $('#table').innerHTML = tableContent();
    return;
  }
  if (busy) return;
  if (!['save', 'reset'].includes(name) && !permitNavigation()) return;
  if (name === 'play') {
    const sprite = nav.no,
      urls = ['default', 'draft'].map(
        (v) =>
          '/play/?balance=' +
          v +
          '&revision=' +
          (v === 'draft' ? model.draft.revision : model.published.revision) +
          '&trainer=blue&sprite=' +
          sprite,
      );
    openDialog(
      '对照试玩',
      `<p>两版均从种子 1234 开始，使用同一训练家和搭档。选择一版会在新标签页开始新一局。</p><label class="field-label" for="play-sprite">出战搭档</label><select id="play-sprite">${catalog.companions
        .map(
          (c) =>
            `<option value="${c.no}" ${c.no === sprite ? 'selected' : ''}>${esc(c.no + ' · ' + c.name)}</option>`,
        )
        .join(
          '',
        )}</select><div class="compare-links" style="margin-top:14px"><a class="play-link" data-play="default" target="_blank" rel="noopener" href="${esc(urls[0])}"><b>▷ 项目默认</b><small>${esc(revisionLabel(model.published.revision))}</small></a><a class="play-link primary" data-play="draft" target="_blank" rel="noopener" href="${esc(urls[1])}"><b>▷ 草稿试玩</b><small>已保存的草稿</small></a></div>`,
    );
    return;
  }
  if (name === 'review') {
    const keys = differentKeys();
    const diffs = keys
      .map((key) => {
        const f = byKey.get(key);
        if (!f) return '';
        return `<div class="diff-row"><div><strong>${esc(f.label)}</strong><small class="meta">${esc(key)}</small><small>${esc(f.risk)}</small></div><span class="mono nowrap">${fmt(fieldValue(f, project(), defaultValues))} → ${fmt(fieldValue(f, draft(), draftValues))}</span></div>`;
      })
      .join('');
    const mapChange = keys.some((k) => byKey.get(k)?.apply === 'regenerate');
    const checks = keys.length ? await api('inspect','POST',{snapshot:draft()}) : {warnings:[]};
    const crossRules = (checks.warnings || []).filter(w => !keys.some(k => w === byKey.get(k)?.label + '：' + byKey.get(k)?.risk));
    const overall = crossRules.length ? '<div class="risk-box"><strong>整套草稿的联动风险</strong><p>' + crossRules.map(esc).join('<br>') + '</p></div>' : '';
    openDialog(
      '审阅与定稿',
      keys.length
        ? `<p>此版本包含 ${keys.length} 项调整，将随下一次游戏构建交付。</p>${overall}${diffs}${mapChange ? '<p class="risk-box">请核对地图预览和连通性，再定稿。</p>' : ''}`
        : '<p>草稿与项目默认一致，暂无改动。</p>',
      button('close', '返回') +
        (mapChange ? button('open-map', '查看地图') : '') +
        button('publish', '设为项目默认', 'primary', keys.length ? '' : 'disabled'),
    );
    return;
  }
  if (name === 'restore') {
    openDialog(
      '恢复历史版本',
      `<p>恢复 ${esc(revisionLabel(buttonEl.dataset.revision))} 将生成一条新的定稿记录。当前项目版本仍可在历史中找到。</p>`,
      button('close', '取消') +
        button(
          'confirm-restore',
          '恢复此版',
          'primary',
          'data-revision="' + esc(buttonEl.dataset.revision) + '"',
        ),
    );
    return;
  }
  if (name === 'open-map') {
    dialog.close();
    go('map');
    return;
  }
  busy = true;
  buttonEl.disabled = true;
  try {
    if (name === 'save' || name === 'reset') {
      const snapshot = candidate(name === 'reset');
      const checked = await api('inspect', 'POST', { snapshot });
      if (!checked.ok) throw Error(checked.errors.join('；'));
      model = await api('draft', 'PUT', { snapshot, expectedRevision: model.draft.revision });
      notice(name === 'save' ? '草稿已保存' : '已恢复此项数值');
    } else if (name === 'publish') {
      model = await api('publish', 'POST', {
        expectedRevision: model.draft.revision,
        expectedPublishedRevision: model.published.revision,
      });
      dialog.close();
      notice('已设为项目默认');
    } else if (name === 'confirm-restore') {
      const entry = model.history.find((h) => String(h.revision) === buttonEl.dataset.revision);
      model = await api('rollback', 'POST', {
        revision: entry.revision,
        expectedPublishedRevision: model.published.revision,
        expectedRevision: model.draft.revision,
      });
      dialog.close();
      notice('历史版本已恢复');
    } else if (name === 'map') {
      buttonEl.textContent = '正在生成…';
      generation = await api('map', 'POST', { expectedRevision: model.draft.revision });
      generation.terrain = terrainKey();
      notice('地图预览已生成');
    }
    await updateEffective();
    render();
  } catch (e) {
    if (e.status === 409) {
      const unsaved = name === 'save' ? $('#number')?.value : undefined;
      model = await api('state');
      await updateEffective();
      render();
      if (dialog.open) dialog.close();
      if (unsaved !== undefined && $('#number')) {
        $('#number').value = unsaved;
        inputPending = true;
        await showMetrics(true);
      }
      notice('版本已更新。请核对最新草稿后重试。');
    } else if (name === 'save' && $('#input-errors')) $('#input-errors').textContent = e.message;
    else {
      notice(e.message);
      if (dialog.open) {
        let msg = $('#dialog-error');
        if (!msg) {
          msg = document.createElement('p');
          msg.id = 'dialog-error';
          msg.className = 'errors';
          $('.dialog-main').append(msg);
        }
        msg.textContent = e.message;
      }
    }
  } finally {
    busy = false;
    buttonEl.disabled = false;
    if (name === 'map') buttonEl.textContent = '生成草稿预览';
  }
}
document.addEventListener('click', (event) => {
  const b = event.target.closest('button');
  if (!b) return;
  if (b.id === 'mobile-nav') {
    $('#sidebar').classList.toggle('open');
    return;
  }
  if (busy) return;
  if (b.dataset.nav) go(b.dataset.nav);
  else if (b.dataset.group) go('work', b.dataset.group);
  else if (b.dataset.tab) {
    if (!permitNavigation()) return;
    nav.tab = b.dataset.tab;
    nav.index = 0;
    firstField();
    render();
  } else if (b.dataset.key || b.dataset.related) detail(b.dataset.key || b.dataset.related, true);
  else if (b.dataset.role) {
    if (!permitNavigation()) return;
    nav.role = b.dataset.role;
    nav.index = 0;
    firstField();
    render();
  } else if (b.dataset.action) act(b.dataset.action, b).catch((e) => notice(e.message));
});
document.addEventListener('input', (event) => {
  if (event.target.id === 'search') {
    nav.search = event.target.value;
    nav.index = 0;
    $('#table').innerHTML = tableContent();
  }
  if (event.target.id === 'number') {
    inputPending = true;
    clearTimeout(editTimer);
    ++editSequence;
    editTimer = setTimeout(() => showMetrics(true), 180);
  }
});
document.addEventListener('change', (event) => {
  if (event.target.id === 'sprite') {
    if (!permitNavigation()) {
      event.target.value = nav.no;
      return;
    }
    nav.no = Number(event.target.value);
    nav.index = 0;
    firstField();
    render();
  }
  if (event.target.id === 'play-sprite') {
    const no = event.target.value;
    for (const a of dialog.querySelectorAll('[data-play]')) {
      const url = new URL(a.href);
      url.searchParams.set('sprite', no);
      a.href = url.href;
    }
  }
});
document.addEventListener('keydown', (e) => {
  if (
    e.key === '/' &&
    !dialog.open &&
    !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName) &&
    $('#search')
  ) {
    e.preventDefault();
    $('#search').focus();
  }
});
window.addEventListener('beforeunload', (e) => {
  if (inputPending) {
    e.preventDefault();
    e.returnValue = '';
  }
});
async function init() {
  [catalog, model] = await Promise.all([api('catalog'), api('state')]);
  fields = catalog.fields;
  byKey = new Map(fields.map((f) => [f.key, f]));
  for (const f of fields) f.searchable = searchText(f);
  groups = [
    ...new Map(fields.filter((f) => !/^(COMPANION|WILD|CLIP)\./.test(f.key)).map((f) => [f.category, f.key])),
  ];
  const preferred = [
    '移动与碰撞',
    '搭档跟随',
    '技能模板',
    '刷怪与敌人',
    '守卫与结算',
    '奖励与经济',
    '祝福与道具',
    '地形与地图',
  ];
  const rank = (group) => (preferred.includes(group) ? preferred.indexOf(group) : preferred.length);
  groups.sort(([a], [b]) => rank(a) - rank(b));
  await updateEffective();
  render();
}
init().catch((e) => {
  $main.innerHTML = `<div class="card body-pad"><h2>工作台未能载入</h2><p>${esc(e.message)}</p>${button('reload', '重新载入')}</div>`;
  $main.querySelector('button').onclick = () => location.reload();
});
