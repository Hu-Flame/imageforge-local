// 所有解码和编码都经过同一条串行任务链。参数改变会撤销尚未交付的预览。
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const all = q => [...document.querySelectorAll(q)];
  const form = $('options'), list = $('list'), viewer = IF.viewer;
  const defaults = {format:'webp', resize:'original', mark:'text', axis:'vertical', pixel:'mono'};
  const opts = {...defaults}, names = {convert:'转换设置',stitch:'拼接设置',grid:'切图设置',chip:'取模设置'};
  const defaultPatterns = {convert:'{name}_converted.{ext}',stitch:'拼接图.{ext}',grid:'{name}_{row}_{col}.{ext}'};
  const patterns = {...defaultPatterns};
  let items = [], selected, serial = 0, mode = 'convert', logo = null, initial = false;
  let busy = false, cancelled = false, sequence = Promise.resolve(), controller, timer, notifyTimer;
  let current = null, tileIndex = 0, estimateRev = 0, dragging, copyController;
  const pause = () => new Promise(resolve => setTimeout(resolve,0));
  const count = () => items.length;
  const num = id => {
    const input = $(id);
    const n = input.valueAsNumber;
    return Math.max(+input.min,Math.min(+input.max,Number.isFinite(n) ? Math.round(n) : +input.min));
  };
  const size = bytes => {
    if (bytes < 1024) return bytes+' B';
    if (bytes < 1048576) return +(bytes/1024).toFixed(1)+' KB';
    return +(bytes/1048576).toFixed(2)+' MB';
  };
  const dims = obj => obj.width+' × '+obj.height;
  const pad = (n, places=2) => String(n).padStart(places,'0');
  function savings(before,after) {
    const delta = (after/before - 1)*100;
    const el = document.createElement('em');
    el.className = 'mono' + (delta>0?' gain':'');
    const precision = Math.abs(delta)<1 || delta<=-99.5 ? 1 : 0;
    el.textContent = (delta>0?'+':'') + Number(delta.toFixed(precision)) + '%';
    if (delta<=-99.95) el.textContent = '<−99.9%';
    el.title = '相对原始文件的体积变化';
    return el;
  }
  function notify(message) {
    clearTimeout(notifyTimer);
    $('toast').textContent = message;
    $('toast').hidden = false;
    notifyTimer = setTimeout(() => {$('toast').hidden = true;},3600);
  }
  IF.notify = notify;
  function errorText(err) {
    if (err.name === 'AbortError') return '已取消';
    if (err.name === 'NotAllowedError') return '未获得写入权限，可改用 ZIP 下载';
    if (err.name === 'QuotaExceededError') return '存储空间不足，请更换目录或分批处理';
    if (err.name === 'SecurityError') return '浏览器限制了此操作，请使用本地启动器';
    return err.message || '处理失败，请检查输入文件与参数';
  }
  function hint(message='') {
    $('message').hidden = !message;
    $('message').textContent = message;
  }
  function run(job) {
    sequence = sequence.then(job).catch(err => {
      if (err.name !== 'AbortError') notify(errorText(err));
    });
    return sequence;
  }
  function abortPreview() {
    controller?.abort();
    clearTimeout(timer);
  }
  function stats(...parts) {
    const row = $('stats');
    row.replaceChildren();
    for (const part of parts) {
      if (typeof part === 'string' || part instanceof Node) row.append(part);
      else {
        const span = document.createElement('span'), value = document.createElement('span');
        value.className = 'mono';
        value.textContent = part[1];
        span.append(part[0],value);
        row.append(span);
      }
    }
  }
  function settings() {
    return {
      ...opts, quality:num('quality'), bg:$('bg').value, svgScale:+$('svgScale').value,
      sizes:all('#icoBox :checked').map(e=>+e.value),
      resize:opts.resize==='fixed'?$('fitMode').value:opts.resize,
      percent:num('percent'),width:num('width'),height:num('height'),
      mark:$('water').checked?opts.mark:'none', text:$('text').value, fontSize:num('fontSize'),
      color:$('color').value, opacity:num('opacity'),angle:num('angle'),position:$('position').value,logoScale:num('logoScale'),
      gap:num('gap'),margin:num('margin'),unify:$('unify').checked,rows:num('rows'),cols:num('cols'),
      screenWidth:num('screenWidth'),screenHeight:num('screenHeight'),name:$('variable').value,
      threshold:num('threshold'),invert:$('invert').checked,dither:$('dither').checked,
      direction:$('direction').value,endian:$('endian').value,pattern:$('pattern').value.trim()
    };
  }
  function validate(s) {
    if (mode !== 'chip' && s.format==='ico' && !s.sizes.length) throw new Error('至少勾选一种图标尺寸');
    if (mode==='convert' && s.mark==='logo' && !logo) throw new Error('请选择 PNG 水印图片');
    if (mode==='convert' && s.mark==='text' && !s.text.trim()) throw new Error('请输入水印文字');
    if (mode==='chip' && s.screenWidth*s.screenHeight>1048576) throw new Error('取模最多支持 1,048,576 个像素，请减小目标尺寸');
    if (mode==='grid') IF.tileRect(selected.width,selected.height,s.rows,s.cols,0);
  }

  // 保留后缀与同名序号的空间，同时遵守 UTF-8 字节限制，避免切断 Unicode 码点。
  const utf8 = new TextEncoder();
  function safeStem(value) {
    const clean = value.replace(/[\\/:*?"<>|\x00-\x1f\x7f-\x9f\ud800-\udfff]/gu,'_')
      .normalize('NFC').trim().replace(/^[. ]+/,'');
    let stem='', bytes=0;
    for (const ch of clean) {
      bytes+=utf8.encode(ch).length;
      if (bytes>230) break;
      stem+=ch;
    }
    stem=stem.replace(/[.\s]+$/u,'') || 'image';
    return IF.isReservedName(stem)?'_'+stem:stem;
  }

  function filename(s,item,index) {
    const ext = s.format==='jpeg'?'jpg':s.format;
    const name = item.file.name.replace(/\.[^.]*$/,'') || 'image';
    let pattern = s.pattern || defaultPatterns[mode];
    if (mode==='grid' && !/\{(row|col|index)\}/.test(pattern)) {
      pattern = pattern.replace(/\.?\{ext\}$/i,'')+'_{row}_{col}.{ext}';
    }
    const fields = {name,index:pad(index+1,3),ext,row:pad(Math.floor(index/s.cols)+1),col:pad(index%s.cols+1)};
    const stem = pattern.replace(/\{(name|index|ext|row|col)\}/g,(_,key)=>fields[key])
      .replace(/\.(png|jpe?g|webp|ico|bmp)$/i,'');
    return safeStem(stem)+'.'+ext;
  }
  function sampleName() {
    if (mode==='chip') return;
    const target = mode==='stitch'?items[0]:selected;
    const index = mode==='grid'?tileIndex:mode==='convert'?items.indexOf(selected):0;
    $('nameExample').textContent = target ? '示例　'+filename(settings(),target,index) : '支持 {name}、{index} 和 {ext}';
  }
  function actions() {
    const grid = mode==='grid', chip = mode==='chip', stitched = mode==='stitch';
    const n = grid?num('rows')*num('cols'):count();
    $('batch').querySelector('span').textContent = chip?'下载头文件 .h':stitched?'下载拼接图':'打包下载 ZIP'+(n?' ('+n+')':'');
    $('save').querySelector('span').textContent = chip?'下载 .bin':grid?'下载第 '+(tileIndex+1)+' 片':stitched?'下载 ZIP':'下载当前';
    $('write').querySelector('span').textContent = chip?'复制数组':'保存到文件夹';
    for (const id of ['batch','save','write']) $(id).disabled = !current || busy;
    $('extraExports').hidden = mode!=='convert' || busy;
    $('pdf').disabled = !current || busy;
    $('copyPreview').hidden = mode!=='convert';
    const encoded = mode==='convert' && current?.blob;
    $('base64').disabled = $('copyPreview').disabled = !encoded || busy || !!copyController;
    const large = encoded && encoded.size > 2*1024*1024;
    $('base64Hint').hidden = !large;
    $('copyPreview').classList.toggle('large',!!large);
    if (large) {
      const length = 4*Math.ceil(encoded.size/3)+('data:'+encoded.type+';base64,').length;
      $('base64Hint').textContent = '图片超过 2 MB，复制文本约 '+size(length);
    }
    $('copyPreview').title = large ? '复制 Base64 (Data URL) · '+$('base64Hint').textContent : '复制 Base64 (Data URL)';
    $('copy').disabled = !current || busy;
    $('clear').disabled = !count() || busy;
    $('prev').disabled = $('next').disabled = count()<2 || stitched;
    $('page').textContent = stitched ? count()+' 张' : (items.indexOf(selected)+1)+' / '+count();
    $('title').textContent = !selected?'图片预览':stitched?'拼接预览':selected.file.name;
  }
  function sync() {
    const s = settings(), orig = opts.resize==='original';
    for (const el of all('[data-for]')) el.hidden = !el.dataset.for.split(' ').includes(mode);
    $('heading').textContent = names[mode];
    $('codeBox').hidden = mode!=='chip';
    for (const el of all('[data-mode]')) el.setAttribute('aria-pressed',el.dataset.mode===mode);
    for (const el of all('.choice')) {
      const value = el.dataset.key ? opts[el.dataset.key] :
        el.dataset.presets==='tiles'?s.rows+'x'+s.cols:s.screenWidth+'x'+s.screenHeight;
      for (const btn of el.children) btn.setAttribute('aria-pressed',btn.value===value);
    }
    for (const input of form.querySelectorAll('input[type=range],input[type=color]')) {
      const out = form.querySelector('output[for="'+input.id+'"]');
      const unit = input.id==='angle'?'°':input.id==='threshold'?'':'%';
      out.textContent = input.type==='color'?input.value.toUpperCase():input.value+unit;
      if (input.type==='range') input.style.setProperty('--value',(input.value-input.min)/(input.max-input.min)*100+'%');
    }
    $('qualityBox').hidden = !['jpeg','webp'].includes(s.format);
    $('bgBox').hidden = !['jpeg','bmp'].includes(s.format) && mode!=='stitch' && !(mode==='convert' && s.resize==='contain');
    $('icoBox').hidden = s.format!=='ico';
    $('svgBox').hidden = mode!=='convert' || !items.some(item=>item.svg);
    $('svgNote').textContent = selected?.svg ? '先按倍率绘制矢量图，再应用下方尺寸。' : '仅影响队列中的 SVG 文件。';
    $('percentBox').hidden = s.resize!=='percent';
    $('sizeBox').hidden = s.resize==='percent';
    $('lock').hidden = opts.resize==='fixed';
    $('fitMode').hidden = opts.resize!=='fixed';
    $('limitNote').hidden = s.resize!=='limit';
    $('width').disabled = $('height').disabled = orig;
    if (orig) {
      $('width').value = selected?.width || '';
      $('height').value = selected?.height || '';
    }
    $('markBox').hidden = s.mark==='none';
    $('textBox').hidden = s.mark!=='text';
    $('logoBox').hidden = s.mark!=='logo';
    $('unifyLabel').textContent = s.axis==='vertical'?'统一宽度':'统一高度';
    $('monoBox').hidden = s.pixel!=='mono';
    $('rgbBox').hidden = s.pixel==='mono';
    $('tileInfo').textContent = '共 '+s.rows*s.cols+' 片，点击预览可单独选择切片。';
    sampleName();
    actions();
  }

  function showSize(item) {
    const el = item.el.querySelector('.sizes');
    el.textContent = size(item.file.size).replace(' ','');
    if (mode!=='convert') return;
    if (item.rev===estimateRev && item.out) {
      el.append(' → '+size(item.out).replace(' ',''),savings(item.file.size,item.out));
    } else el.append(item.rev===estimateRev?' → 失败':' → …');
  }
  function makeItem(file,src) {
    const el = $('itemTemplate').content.firstElementChild.cloneNode(true);
    const item = {id:++serial,file,width:src.width,height:src.height,el,svg:IF.isSVG(file)};
    el.querySelector('.thumbnail').append(IF.thumbnail(src,120));
    el.querySelector('strong').textContent = file.name;
    el.querySelector('.dims').textContent = dims(item);
    el.title = file.name;
    el.querySelector('.select').onclick = () => select(item);
    el.querySelector('[data-act=up]').onclick = () => move(item,-1);
    el.querySelector('[data-act=down]').onclick = () => move(item,1);
    el.querySelector('[data-act=remove]').onclick = () => remove(item);
    el.onkeydown = e => {
      if (e.altKey && ['ArrowUp','ArrowDown'].includes(e.key)) {
        e.preventDefault();
        move(item,e.key==='ArrowUp'?-1:1);
        el.querySelector('.select').focus();
      }
    };
    el.ondragstart = e => {
      dragging = item;
      e.dataTransfer.setData('text/plain',String(item.id));
      e.dataTransfer.effectAllowed = 'move';
    };
    el.ondragover = e => {
      if (!dragging) return;
      e.preventDefault();
      el.classList.add('target');
    };
    el.ondragleave = () => el.classList.remove('target');
    el.ondragend = () => { dragging = null; all('.target').forEach(el=>el.classList.remove('target')); };
    el.ondrop = e => {
      if (!dragging) return;
      e.preventDefault();
      const delta = items.indexOf(item)-items.indexOf(dragging);
      el.classList.remove('target');
      move(dragging,delta);
      dragging = null;
    };
    return item;
  }
  function updateQueue() {
    $('count').textContent = count();
    $('total').textContent = '共 '+count()+' 张图片';
    $('sum').textContent = size(items.reduce((sum,item)=>sum+item.file.size,0));
    items.forEach((item,i) => {
      item.el.classList.toggle('active',item===selected);
      item.el.querySelector('.select').setAttribute('aria-pressed',item===selected);
      item.el.querySelector('[data-act=up]').disabled = !i;
      item.el.querySelector('[data-act=down]').disabled = i===count()-1;
      showSize(item);
    });
    sync();
  }
  function select(item) {
    if (!item || busy) return;
    const changed = item!==selected;
    selected = item;
    if (changed) tileIndex = 0;
    updateQueue();
    if (changed && mode!=='stitch') {
      viewer.clear();
      schedule(0);
    }
    item.el.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function move(item,delta) {
    const i = items.indexOf(item), j = i+delta;
    if (busy || !delta || j<0 || j>=count() || i<0) return;
    items.splice(i,1);
    items.splice(j,0,item);
    list.insertBefore(item.el,list.children[j+(j>i?1:0)] || null);
    updateQueue();
    if (mode==='stitch') schedule(0);
  }
  function disposeItem(item) {
    if (dragging===item) dragging=null;
    IF.dispose(item.el.querySelector('canvas'));
    item.el.remove();
  }
  function remove(item) {
    if (busy) return;
    const i = items.indexOf(item);
    disposeItem(item);
    items.splice(i,1);
    if (selected===item) {
      selected = items[Math.min(i,count()-1)];
      tileIndex = 0;
      viewer.clear();
    }
    updateQueue();
    schedule(0);
  }
  function clearAll() {
    abortPreview();
    copyController?.abort();
    showImportFailures([]);
    retireDownloads();
    items.forEach(disposeItem);
    items = [];
    viewer.clear();
    selected = current = null;
    tileIndex = 0;
    initial = false;
    $('code').value = '';
    updateQueue();
    hint();
    stats('等待添加图片');
  }

  function progress(label,done,total) {
    $('progress').querySelector('span').textContent = label+'　'+done+' / '+total;
    $('progress').value = total?done/total:0;
  }
  function lock(active) {
    busy = active;
    for (const target of [form,list,$('modes'),document.querySelector('.imports'),$('demo'),$('tryDemo'),$('reset'),document.querySelector('.preview-bar')]) target.inert = active;
    $('progress').hidden = !active;
    $('batch').hidden = $('save').parentElement.hidden = active;
    $('cancel').disabled = false;
    cancelled = false;
    actions();
  }
  function stopIfCancelled() {
    if (cancelled) throw new DOMException('已取消','AbortError');
  }
  function showImportFailures(messages) {
    const box=$('importFailures'), details=box.querySelector('ul');
    details.replaceChildren();
    box.hidden=!messages.length;
    if (!messages.length) return;
    box.querySelector('summary').textContent='已跳过 '+messages.length+' 张图片';
    for (const message of messages) {
      const row=document.createElement('li');
      row.textContent=message;
      details.append(row);
    }
    box.open=true;
    notify(messages.length===1?messages[0]:'已跳过 '+messages.length+' 张图片，详情见图片队列');
  }
  function load(files, demo=false) {
    if (busy) return;
    const chosen = [...files].filter(IF.isSupportedFile);
    if (!chosen.length && !demo) return notify('未找到支持的图片文件');
    const cold = demo && (!count() || initial);
    abortPreview();
    lock(true);
    progress(demo?'生成示例':'导入图片',0,demo?4:chosen.length);
    run(async () => {
      let first;
      const failures=[];
      try {
        const inputs = demo?await IF.makeDemos():chosen;
        for (let i=0; i<inputs.length; i++) {
          if (cancelled) break;
          const file = inputs[i];
          let src;
          try {
            src = await IF.decode(file);
            const item = makeItem(file,src);
            if (!first && initial) clearAll();
            first ||= item;
            items.push(item);
            list.append(item.el);
            showSize(item);
          } catch (err) {
            failures.push(file.name+' · '+errorText(err));
          } finally { IF.release(src); }
          progress('导入图片',i+1,inputs.length);
          if (i%8===0) await pause();
        }
        if (first) {
          selected = first;
          tileIndex = 0;
          initial = cold;
          viewer.clear();
          first.el.scrollIntoView({block:'nearest',inline:'nearest'});
        }
        showImportFailures(failures);
        if (cancelled) notify('已停止导入，保留已添加的图片');
      } finally {
        lock(false);
        updateQueue();
        schedule(0);
      }
    });
  }

  async function convert(item,s,logoSource,preview,signal,pdfWriter) {
    let src, output, after;
    try {
      const iconEdge = item.svg && s.format==='ico' ? Math.max(...s.sizes)*s.svgScale : 0;
      src = await IF.decode(item.file,s.svgScale,iconEdge);
      signal?.throwIfAborted();
      if (pdfWriter) stopIfCancelled();
      output = IF.transform(src,s,logoSource);
      if (!preview || (item.svg && (s.svgScale>1 || iconEdge))) { IF.release(src); src=null; }
      const blob = await IF.encode(output,s);
      signal?.throwIfAborted();
      // PDF 使用独立的 JPEG 参数，不得覆盖队列中的目标格式和体积。
      if (pdfWriter) {
        const {width,height} = output;
        IF.dispose(output);
        output=null;
        stopIfCancelled();
        const jpeg = new Uint8Array(await blob.arrayBuffer());
        stopIfCancelled();
        pdfWriter.add(jpeg,width,height);
        return;
      }
      item.rev = estimateRev;
      item.out = blob.size;
      item.el.title = item.file.name;
      showSize(item);
      if (preview) {
        if (s.format==='ico') after = IF.iconCanvas(output,Math.max(...s.sizes));
        IF.dispose(output);
        output = null;
        // 高倍率 SVG 左侧仍使用 1× 原图，避免把处理后的分辨率当作原图。
        src ||= await IF.decode(item.file);
        signal.throwIfAborted();
        after ||= await IF.decode(blob);
        signal.throwIfAborted();
        stats(['原图',dims(item)],['输出',dims(after)],['体积',size(item.file.size)+' → '+size(blob.size)],savings(item.file.size,blob.size));
        viewer.show({key:'convert'+item.id,before:src,after});
        src = after = null; // 现在由预览器持有
      }
      return blob;
    } finally {
      IF.dispose(output);
      IF.release(src);
      IF.release(after);
    }
  }
  async function previewConversion(item,s,signal) {
    let logoSource;
    try {
      if (s.mark==='logo') logoSource = await IF.decode(logo);
      signal.throwIfAborted();
      current = {blob:await convert(item,s,logoSource,true,signal)};
      actions();
      // 未选项只保存体积。用户改动参数时立刻停止下一项。
      for (const other of [...items]) {
        signal.throwIfAborted();
        if (other===item || other.rev===estimateRev) continue;
        await pause();
        signal.throwIfAborted();
        try {
          await convert(other,s,logoSource,false,signal);
        } catch (err) {
          signal.throwIfAborted();
          other.rev=estimateRev;
          other.out=null;
          showSize(other);
          other.el.title = other.file.name+' · '+errorText(err);
        }
      }
    } finally { IF.release(logoSource); }
  }
  async function previewStitch(s,signal) {
    let output, after;
    try {
      output = await IF.stitch(items,{...s,signal,onProgress:(done,total)=>stats('拼接中 '+done+' / '+total)});
      signal.throwIfAborted();
      const blob = await IF.encode(output,s);
      signal.throwIfAborted();
      if (s.format==='ico') after = IF.iconCanvas(output,Math.max(...s.sizes));
      IF.dispose(output);
      output=null;
      after ||= await IF.decode(blob);
      signal.throwIfAborted();
      stats(['拼接',count()+' 张'],['输出',dims(after)],['体积',size(blob.size)]);
      viewer.show({key:'stitch',after});
      after=null;
      current = {blob};
    } finally {
      IF.dispose(output);
      IF.release(after);
    }
  }
  function selectTile(index) {
    if (busy || mode!=='grid' || !current?.grid) return false;
    const s = settings();
    tileIndex = index;
    const rect = IF.tileRect(selected.width,selected.height,s.rows,s.cols,index);
    stats(['原图',dims(selected)],['第 '+(index+1)+' 片',dims(rect)],['共',s.rows*s.cols+' 片']);
    actions();
    sampleName();
  }
  async function previewSingle(item,s,signal) {
    let src,after;
    try {
      src = await IF.decode(item.file);
      signal.throwIfAborted();
      if (mode==='grid') {
        if (tileIndex>=s.rows*s.cols) tileIndex=0;
        current = {grid:true};
        viewer.show({key:'grid'+item.id,after:src,grid:{rows:s.rows,cols:s.cols,index:tileIndex,onSelect:selectTile}});
        src=null;
        selectTile(tileIndex);
      } else {
        const w = s.screenWidth, h = s.screenHeight;
        after = IF.canvas(w,h);
        const ctx = IF.context(after);
        ctx.drawImage(src,0,0,w,h);
        const result = IF.toArray(ctx.getImageData(0,0,w,h).data,w,h,{...s,mode:s.pixel});
        ctx.putImageData(new ImageData(result.pixels,w,h),0,0);
        $('code').value = result.code;
        current = {bytes:result.bytes,code:result.code};
        stats(['屏幕',dims(after)],['格式',s.pixel==='rgb565'?'RGB565':'1-bit'],['数据',size(result.bytes.length)]);
        viewer.show({key:'chip'+item.id,after,pixel:true});
        after=null;
      }
    } finally {
      IF.release(src);
      IF.release(after);
    }
  }
  function schedule(delay=130, dirty=false) {
    abortPreview();
    copyController?.abort();
    retireDownloads();
    hint();
    if (dirty && mode==='convert') {
      estimateRev++;
      for (const item of items) showSize(item);
    }
    current = null;
    actions();
    if (!selected) {
      viewer.clear();
      $('code').value = '';
      stats('等待添加图片');
      return;
    }
    const item = selected;
    controller = new AbortController();
    const {signal} = controller;
    stats('正在更新预览…');
    timer = setTimeout(()=>run(async () => {
      if (signal.aborted) return;
      const s = settings();
      try {
        validate(s);
        viewer.freeLargeImages();
        if (mode==='convert') await previewConversion(item,s,signal);
        else if (mode==='stitch') await previewStitch(s,signal);
        else await previewSingle(item,s,signal);
      } catch (err) {
        if (signal.aborted) return;
        current = null;
        viewer.clear(false);
        $('code').value = '';
        if (mode==='convert') {
          item.rev=estimateRev;
          item.out=null;
          showSize(item);
        }
        hint(errorText(err));
        stats('请调整参数后重试');
      } finally {
        if (!signal.aborted) actions();
      }
    }),delay);
  }

  // 解码临时 URL 由 pipeline.js 回收。这里只管理尚在交给浏览器的下载链接。
  const downloads = new Map();
  function revokeDownload(url) {
    if (!downloads.has(url)) return;
    clearTimeout(downloads.get(url));
    downloads.delete(url);
    URL.revokeObjectURL(url);
  }
  function retireDownloads() {
    for (const [url,timerId] of downloads) {
      // 允许同一个事件中的 click 先交给浏览器，再释放对应 Blob。
      clearTimeout(timerId);
      downloads.set(url,setTimeout(revokeDownload,0,url));
    }
  }
  window.addEventListener('pagehide',()=>{
    for (const url of downloads.keys()) revokeDownload(url);
  });
  function download(blob,name,reportFailure=hint) {
    const link = document.createElement('a');
    let url;
    try {
      url = URL.createObjectURL(blob);
      downloads.set(url,setTimeout(revokeDownload,3000,url));
      link.href=url;
      link.download=name;
      document.body.append(link);
      link.click();
      return true;
    } catch (err) {
      revokeDownload(url);
      reportFailure('下载失败。'+errorText(err));
      return false;
    } finally {
      link.remove();
    }
  }
  // 直接读取预览使用的成品 Blob，保证与单张下载逐字节一致。仅在点击时生成文本。
  async function copyDataURL() {
    if (mode!=='convert' || busy || !current?.blob || copyController) return;
    const target=current;
    copyController=new AbortController();
    $('toast').hidden=true;
    actions();
    try {
      const text=await IF.imageDataURL(target.blob,target.blob.type,copyController.signal);
      if (target!==current || mode!=='convert') return;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        if (target!==current || copyController.signal.aborted) return;
        // file:// 或权限受限时，尝试浏览器的本地复制命令。
        const field=document.createElement('textarea');
        const focused=document.activeElement;
        field.readOnly=true;
        field.style.cssText='position:fixed;top:0;left:-10000px';
        try {
          field.value=text;
          document.body.append(field);
          field.select();
          if (!document.execCommand('copy')) throw new Error('无法复制');
        } catch {
          field.value='';
          const manual=$('manualText');
          $('manualCopy').showModal();
          manual.value=text;
          manual.focus();
          manual.select();
          return;
        } finally {
          field.remove();
          if (!$('manualCopy').open) focused?.focus({preventScroll:true});
        }
      }
      notify('已复制 Data URL · '+text.length.toLocaleString('zh-CN')+' 个字符 · 文本 '+size(text.length)+' · 图片 '+size(target.blob.size));
    } catch (err) {
      if (err.name!=='AbortError') notify('复制失败，请检查剪贴板权限或使用本地启动器后重试');
    } finally {
      copyController=null;
      actions();
    }
  }

  function pdfSelection() {
    const n=$('pdfPages').querySelectorAll(':checked').length;
    $('pdfAll').checked=n===count();
    $('pdfAll').indeterminate=n>0 && n<count();
    $('pdfCount').textContent='已选 '+n+' / '+count()+' 张';
    $('pdfExport').disabled=busy || !n;
  }
  function pdfDisplay() {
    $('pdfMargins').hidden=$('pdfLayout').value==='auto';
    const q=$('pdfQuality');
    q.style.setProperty('--value',(q.value-1)/99*100+'%');
    $('pdfDialog').querySelector('output[for=pdfQuality]').textContent=q.value+'%';
    $('pdfDialog').querySelector('output[for=pdfBg]').textContent=$('pdfBg').value.toUpperCase();
  }
  function openPdf() {
    if (mode!=='convert' || busy || !current || $('pdfDialog').open) return;
    $('pdfBg').value=$('bg').value;
    $('pdfQuality').value=$('quality').value;
    const rows=document.createDocumentFragment();
    items.forEach((item,index)=>{
      const label=document.createElement('label'), box=document.createElement('input');
      const name=document.createElement('span'), dimensions=document.createElement('span');
      box.type='checkbox';
      box.checked=true;
      box.value=String(index);
      name.textContent=item.file.name;
      name.title=item.file.name;
      dimensions.className='mono';
      dimensions.textContent=dims(item);
      label.append(box,name,dimensions);
      rows.append(label);
    });
    $('pdfPages').replaceChildren(rows);
    $('pdfPages').scrollTop=0;
    pdfDisplay();
    pdfSelection();
    $('pdfDialog').showModal();
  }
  function exportPdf() {
    if (busy || !$('pdfDialog').open || mode!=='convert' || !current) return;
    const pages=all('#pdfPages input:checked').map(box=>items[+box.value]);
    if (!pages.length) return;
    const s={...settings(),format:'jpeg',bg:$('pdfBg').value,quality:num('pdfQuality')};
    const options={layout:$('pdfLayout').value,margin:$('pdfMargin').value};
    $('pdfExport').disabled=true;
    $('pdfDialog').close();
    abortPreview();
    $('toast').hidden=true;
    hint();
    lock(true);
    progress('生成 PDF',0,pages.length);
    run(async ()=>{
      let logoSource, page, restore=false;
      try {
        validate(s);
        restore=viewer.freeLargeImages();
        const writer=new IF.PdfWriter(options);
        if (s.mark==='logo') logoSource=await IF.decode(logo);
        for (let i=0;i<pages.length;i++) {
          stopIfCancelled();
          page=pages[i];
          await convert(page,s,logoSource,false,null,writer);
          progress('生成 PDF',i+1,pages.length);
          await pause();
        }
        stopIfCancelled();
        page=null;
        const pdf=writer.blob();
        // 大图导出后要重建预览，schedule 会清空参数栏提示，下载错误单独显示。
        if (download(pdf,'ImageForge.pdf',notify)) notify('已生成 PDF · '+pages.length+' 页 · '+size(pdf.size));
      } catch (err) {
        if (err.name==='AbortError') notify('已取消 PDF 导出');
        else notify('PDF 导出失败。'+(page?page.file.name+' · ':'')+errorText(err));
      } finally {
        IF.release(logoSource);
        lock(false);
        if (restore || items.some(item=>item.rev!==estimateRev)) schedule(0);
      }
    });
  }

  async function copyCode() {
    if (!current?.code) return;
    try {
      await navigator.clipboard.writeText(current.code);
    } catch {
      $('code').focus();
      $('code').select();
      if (!document.execCommand('copy')) return notify('代码已选中，请按 Ctrl + C 复制');
    }
    notify('已复制 C 数组代码');
  }
  function uniqueName(used,name) {
    const key = value => value.normalize('NFC').toLowerCase();
    const dot = name.lastIndexOf('.');
    let candidate = name, i=2;
    while (used.has(key(candidate))) candidate = name.slice(0,dot)+' ('+(i++)+')'+name.slice(dot);
    used.add(key(candidate));
    return candidate;
  }
  async function writeFile(folder,name,blob) {
    const handle = await folder.getFileHandle(name,{create:true});
    const stream = await handle.createWritable();
    try {
      await stream.write(blob);
      await stream.close();
    } catch (err) {
      await stream.abort().catch(()=>{});
      throw err;
    }
  }
  async function tileBlob(src,s,i) {
    const rect = IF.tileRect(src.width,src.height,s.rows,s.cols,i);
    const tile = IF.cutTile(src,rect,s);
    try { return await IF.encode(tile,s); }
    finally { IF.dispose(tile); }
  }
  function exportFiles(kind) {
    if (busy || !current) return;
    $('toast').hidden = true;
    $('toast').textContent = '';
    hint();
    if (mode==='chip') {
      if (kind==='folder') return copyCode();
      const codeFile = kind==='batch';
      const name = safeStem(current.code.match(/static const uint\d+_t (\w+)\[/)?.[1] || 'image');
      const blob = codeFile?new Blob([current.code],{type:'text/plain;charset=utf-8'}):new Blob([current.bytes],{type:'application/octet-stream'});
      return download(blob,name+(codeFile?'.h':'.bin'));
    }
    const single = mode==='stitch'?kind==='batch':kind==='save';
    const s = settings(), n = mode==='grid'?s.rows*s.cols:mode==='stitch'?1:count();
    if (single && mode!=='grid') {
      return download(current.blob,filename(s,mode==='stitch'?items[0]:selected,mode==='stitch'?0:items.indexOf(selected)));
    }
    let picker;
    if (kind==='folder') {
      if (typeof window.showDirectoryPicker!=='function') return notify('当前环境不支持目录写入，请使用本地启动器或 ZIP 下载');
      // 文件夹选择必须在用户手势中同步发起。
      try { picker = Promise.resolve(window.showDirectoryPicker({mode:'readwrite'})); }
      catch (err) { return notify(errorText(err)); }
      picker.catch(()=>{});
    }
    const total = single?1:n, snapshot = current;
    abortPreview();
    lock(true);
    progress('准备导出',0,total);
    run(async () => {
      let src, logoSource, done = 0;
      try {
        const folder = picker?await picker:null;
        if (picker && !folder) throw new DOMException('已取消','AbortError');
        stopIfCancelled();
        const zip = !single && !folder?new IF.ZipWriter():null;
        const used = new Set();
        if (folder) {
          for await (const name of folder.keys()) {
            used.add(name.normalize('NFC').toLowerCase());
            stopIfCancelled();
          }
        }
        if (mode==='grid') src = await IF.decode(selected.file);
        if (mode==='convert' && s.mark==='logo') logoSource = await IF.decode(logo);
        for (let j=0; j<total; j++) {
          stopIfCancelled();
          const i = single?tileIndex:j;
          const item = mode==='grid'?selected:items[i];
          const name = uniqueName(used,filename(s,item,i));
          progress(folder?'写入文件夹':'正在导出',done,total);
          let blob;
          if (mode==='grid') blob = await tileBlob(src,s,i);
          else if (mode==='stitch' || item===selected) blob = snapshot.blob;
          else blob = await convert(item,s,logoSource,false);
          stopIfCancelled();
          if (zip) await zip.add(name,blob);
          else if (folder) await writeFile(folder,name,blob);
          else if (!download(blob,name)) return;
          done++;
          progress('正在导出',done,total);
          await pause();
        }
        if (zip) {
          stopIfCancelled();
          if (!download(zip.finish(),mode==='grid'?'ImageForge-切图.zip':'ImageForge.zip')) return;
        }
        notify(folder?'已写入 '+done+' 个文件':zip?'已打包 '+done+' 个文件，已请求下载':'已请求下载');
      } catch (err) {
        if (err.name==='AbortError') notify('已取消'+(picker && done?'，已保存 '+done+' 个文件':''));
        else hint('导出中断'+(picker?'，已写入 '+done+' 个文件':'')+'。'+errorText(err));
      } finally {
        IF.release(src);
        IF.release(logoSource);
        lock(false);
        if (mode==='convert' && items.some(item=>item.rev!==estimateRev)) schedule(0);
      }
    });
  }

  // 各模式共享格式和质量，分别保留命名模板。
  function changeMode(next) {
    if (busy || mode===next) return;
    $('toast').hidden = true;
    if (mode!=='chip') patterns[mode]=$('pattern').value;
    mode=next;
    if (mode!=='chip') $('pattern').value=patterns[mode];
    viewer.clear();
    $('code').value='';
    form.scrollTop=0;
    updateQueue();
    schedule(0,true);
  }
  function reset() {
    if (busy) return;
    form.reset();
    $('pdfLayout').value='auto';
    $('pdfMargin').value='normal';
    Object.assign(opts,defaults);
    logo=null;
    tileIndex=0;
    $('pickLogo').querySelector('span').textContent='选择 PNG 图片';
    Object.assign(patterns,defaultPatterns);
    $('pattern').value = patterns[mode] || '';
    form.scrollTop=0;
    sync();
    schedule(0,true);
  }
  for (const button of all('[data-mode]')) button.onclick=()=>changeMode(button.dataset.mode);
  form.onsubmit = e => e.preventDefault();
  for (const el of all('.choice')) el.onclick = e => {
    const btn = e.target.closest('button');
    if (!btn || busy) return;
    if (el.dataset.key) {
      if (el.dataset.key==='resize' && opts.resize==='original' && !selected) {
        $('width').value=1280;
        $('height').value=720;
      }
      opts[el.dataset.key] = btn.value;
    } else {
      const keys = el.dataset.presets==='tiles'?['rows','cols']:['screenWidth','screenHeight'];
      btn.value.split('x').forEach((value,i)=>$(keys[i]).value=value);
      tileIndex=0;
    }
    sync();
    schedule(0,true);
  };
  form.oninput = e => {
    const target = e.target;
    if (target.type==='file' || busy) return;
    if (target.id==='pattern') return sampleName();
    if (target.id==='position' && target.value==='tile' && !$('angle').valueAsNumber) $('angle').value=-30;
    if (['cols','rows'].includes(target.id)) tileIndex=0;
    sync();
    schedule(target.type==='checkbox'?0:120,true);
  };
  form.addEventListener('focusout',e=>{
    const el=e.target;
    if (el.type==='number' && !el.disabled) el.value=num(el.id);
  });
  $('pickLogo').onclick=()=>$('logo').click();
  $('logo').onchange = async e => {
    const file = e.target.files[0];
    e.target.value='';
    if (!file) return;
    const signature = new DataView(await file.slice(0,4).arrayBuffer());
    if (!/\.png$/i.test(file.name) || signature.byteLength<4 || signature.getUint32(0)!==0x89504e47) {
      return notify('请选择有效的 PNG 图片');
    }
    logo = file;
    $('pickLogo').querySelector('span').textContent=file.name;
    schedule(0,true);
  };
  $('add').onclick = $('drop').onclick = ()=>$('files').click();
  $('folder').onclick = ()=>$('directory').click();
  $('files').onchange = $('directory').onchange = e=>{
    if (e.target.files.length) load(e.target.files);
    e.target.value='';
  };
  window.addEventListener('dragover',e=>{
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    if (!busy) $('dragOverlay').hidden=false;
  });
  window.addEventListener('dragleave',e=>{ if (!e.relatedTarget) $('dragOverlay').hidden=true; });
  window.addEventListener('drop',e=>{
    e.preventDefault();
    $('dragOverlay').hidden=true;
    if (e.dataTransfer.files.length) load(e.dataTransfer.files);
  });
  $('clear').onclick = clearAll;
  $('demo').onclick = $('tryDemo').onclick = ()=>load([],true);
  $('prev').onclick = ()=>select(items[(items.indexOf(selected)+count()-1)%count()]);
  $('next').onclick = ()=>select(items[(items.indexOf(selected)+1)%count()]);
  $('reset').onclick = reset;
  $('help').onclick = $('nameHelp').onclick = ()=>$('guide').showModal();
  $('copy').onclick=copyCode;
  $('copyPreview').onclick=$('base64').onclick=copyDataURL;
  $('manualCopy').onclose=()=>{ $('manualText').value=''; };
  $('pdf').onclick=openPdf;
  $('pdfAll').onchange=()=>{
    for (const box of all('#pdfPages input')) box.checked=$('pdfAll').checked;
    pdfSelection();
  };
  $('pdfPages').onchange=pdfSelection;
  $('pdfLayout').onchange=$('pdfQuality').oninput=$('pdfBg').oninput=pdfDisplay;
  $('pdfCancel').onclick=$('pdfClose').onclick=()=>$('pdfDialog').close();
  $('pdfDialog').onclose=()=>{
    if (!$('pdfDialog').open) {
      $('pdfPages').replaceChildren();
      $('pdfExport').disabled=true;
    }
  };
  $('pdfExport').onclick=exportPdf;
  $('batch').onclick = ()=>exportFiles('batch');
  $('write').onclick = ()=>exportFiles('folder');
  $('save').onclick = ()=>exportFiles('save');
  $('cancel').onclick = () => {cancelled=true; $('cancel').disabled=true;};
  updateQueue();
  load([],true);
})();
