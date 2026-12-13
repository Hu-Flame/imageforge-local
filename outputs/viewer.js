// 只绘制视口内的像素。放大时按原始位图重采样，避免分配整张放大后的画布。
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const view = $('viewport'), surface = $('surface'), split = $('split');
  const left = $('before'), right = $('after'), labels = $('labels');
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const px = value => value + 'px';
  let content, keyed, scale = 1, x = 0, y = 0, splitAt = .5, compare = true;
  let dragging, frame, fitted = true;
  for (const div of [left, right]) div.append(document.createElement('canvas'));

  function position() {
    const w = content.after.width * scale, h = content.after.height * scale;
    const vw = view.clientWidth, vh = view.clientHeight;
    x = clamp(x, -Math.abs(w - vw) / 2, Math.abs(w - vw) / 2);
    y = clamp(y, -Math.abs(h - vh) / 2, Math.abs(h - vh) / 2);
    const l = Math.round((vw - w) / 2 + x), t = Math.round((vh - h) / 2 + y);
    return {w,h,l,t,vw,vh};
  }
  function showDivider(p) {
    const {w,h,l,t,vw,vh} = p;
    const enabled = compare && !!content.before;
    left.hidden = split.hidden = labels.hidden = !enabled;
    if (!enabled) return;
    const min = Math.max(0,-l), max = Math.min(w,vw-l);
    surface.style.setProperty('--split', px(min + (max - min) * splitAt));
    split.setAttribute('aria-valuenow', Math.round(splitAt * 100));
    split.firstElementChild.style.top = px((Math.max(0,-t) + Math.min(h,vh-t)) / 2 - 17);
    labels.hidden = max - min < 164 || Math.min(vh-t,h) - Math.max(-t,0) < 76;
    Object.assign(labels.style, {left:px(l+min+14),top:px(Math.max(t,0)+14),width:px(max-min-28)});
  }
  function paint(canvas, bitmap, p) {
    const {w,h,l,t,vw,vh} = p;
    const ox = Math.max(0,-l), oy = Math.max(0,-t);
    const cw = Math.min(w-ox,vw), ch = Math.min(h-oy,vh);
    if (cw < .01 || ch < .01) return;
    const dpr = Math.min(window.devicePixelRatio || 1,2);
    canvas.width = Math.ceil(cw*dpr);
    canvas.height = Math.ceil(ch*dpr);
    Object.assign(canvas.style,{left:px(ox),top:px(oy),width:px(cw),height:px(ch)});
    const ctx = IF.context(canvas);
    ctx.scale(canvas.width/cw,canvas.height/ch);
    ctx.translate(-ox,-oy);
    const k = Math.min(w/bitmap.width,h/bitmap.height);
    const dw = k*bitmap.width, dh = k*bitmap.height;
    ctx.imageSmoothingEnabled = k < 1 && !content.pixel;
    ctx.drawImage(bitmap,(w-dw)/2,(h-dh)/2,dw,dh);
  }
  function draw() {
    if (!content) return;
    const p = position();
    Object.assign(surface.style,{left:px(p.l),top:px(p.t),width:px(p.w),height:px(p.h)});
    $('zoom').textContent = (scale*100).toFixed(scale < .1 ? 1 : 0) + '%';
    paint(right.firstChild,content.after,p);
    showDivider(p);
    if (!left.hidden) paint(left.firstChild,content.before,p);
  }
  function update() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }
  function fit() {
    if (!content) return;
    const {width,height} = content.after;
    const inset = view.clientWidth < 480 ? 14 : 30;
    scale = Math.max(.001,Math.min((view.clientWidth-2*inset)/width,(view.clientHeight-24)/height,128));
    x = y = 0;
    fitted = true;
    draw();
  }
  function zoom(value, cx = 0, cy = 0) {
    if (!content) return;
    const next = clamp(value,.001,128);
    x = cx + (x-cx)*next/scale;
    y = cy + (y-cy)*next/scale;
    scale = next;
    fitted = false;
    update();
  }
  function releaseImages() {
    if (content) {
      IF.release(content.after);
      IF.release(content.before);
      content = null;
    }
  }
  // 重新编码大图时，暂时只保留已显示的屏幕像素，避免同时持有两组全尺寸位图。
  function freeLargeImages() {
    const pixels = image => image ? image.width*image.height : 0;
    if (!content || pixels(content.before)+pixels(content.after)<=8000000) return false;
    releaseImages();
    return true;
  }
  function clear(showEmpty=true) {
    cancelAnimationFrame(frame);
    dragging = null;
    releaseImages();
    keyed = null;
    for (const div of [left,right]) IF.dispose(div.firstChild);
    $('lines').replaceChildren();
    surface.hidden = labels.hidden = $('tools').hidden = true;
    $('empty').hidden = !showEmpty;
  }
  function markTile(index) {
    const {width,height} = content.after;
    const {rows,cols} = content.grid;
    const r = IF.tileRect(width,height,rows,cols,index);
    const marker = $('lines').lastChild;
    Object.assign(marker.style, {
      position:'absolute',boxShadow:'inset 0 0 0 2px var(--accent)',
      left:r.x/width*100+'%',top:r.y/height*100+'%',
      width:r.width/width*100+'%',height:r.height/height*100+'%'
    });
  }
  function show(item) {
    try {
      present(item);
    } catch (err) {
      // 第一次绘制成功后才接管资源。失败时调用者的 finally 负责释放位图。
      content = null;
      clear(false);
      throw err;
    }
  }
  function present(item) {
    const key = item.key + '/' + item.after.width + 'x' + item.after.height;
    const reset = key !== keyed;
    clear();
    keyed = key;
    content = item;
    surface.hidden = $('tools').hidden = false;
    $('empty').hidden = true;
    $('compare').hidden = $('compare').nextElementSibling.hidden = !item.before;
    const lines = $('lines');
    lines.replaceChildren();
    if (item.grid) {
      const {width,height} = item.after;
      for (const [axis,n,len] of [['left',item.grid.cols,width],['top',item.grid.rows,height]]) {
        for (let i = 1; i < n; i++) {
          const line = document.createElement('span');
          const v = axis === 'left';
          Object.assign(line.style, {left:'0',top:'0',width:v?'1px':'100%',height:v?'100%':'1px'});
          line.style[axis] = Math.floor(len*i/n)/len*100 + '%';
          lines.append(line);
        }
      }
      lines.append(document.createElement('div'));
      markTile(item.grid.index);
    }
    if (reset) splitAt = .5;
    if (reset || fitted) fit(); else draw();
  }
  view.addEventListener('wheel', event => {
    if (!content) return;
    event.preventDefault();
    const box = view.getBoundingClientRect();
    zoom(scale*Math.exp(-Math.sign(event.deltaY)*.18),event.clientX-box.left-box.width/2,event.clientY-box.top-box.height/2);
  },{passive:false});
  view.onpointerdown = e => {
    if (!content || e.button !== 0) return;
    dragging = {divide:split.contains(e.target),x:e.clientX-x,y:e.clientY-y,startX:e.clientX,startY:e.clientY};
    if (dragging.divide) split.focus({preventScroll:true});
    view.setPointerCapture(e.pointerId);
  };
  view.onpointermove = e => {
    if (!content || !dragging) return;
    if (dragging.divide) {
      const p = position(), start = Math.max(0,p.l), end = Math.min(p.vw,p.l+p.w);
      splitAt = clamp((e.clientX-view.getBoundingClientRect().left-start)/(end-start),0,1);
      showDivider(p);
    } else {
      fitted = false;
      x = e.clientX - dragging.x;
      y = e.clientY - dragging.y;
      update();
    }
  };
  view.onpointerup = e => {
    const d = dragging;
    dragging = null;
    if (!d || !content?.grid || Math.hypot(e.clientX-d.startX,e.clientY-d.startY)>4) return;
    const box = surface.getBoundingClientRect();
    const dx = (e.clientX-box.left)/box.width, dy = (e.clientY-box.top)/box.height;
    if (dx<0 || dy<0 || dx>=1 || dy>=1) return;
    const {width,height} = content.after, {rows,cols,onSelect} = content.grid;
    const cell = (fraction,len,n) => Math.ceil((Math.floor(fraction*len)+1)*n/len)-1;
    const index = cell(dy,height,rows)*cols+cell(dx,width,cols);
    if (onSelect(index)!==false) markTile(index);
  };
  view.onpointercancel = view.onlostpointercapture = () => {dragging=null;};
  split.onkeydown = e => {
    if (!content) return;
    const steps = {ArrowLeft:-.02,ArrowRight:.02,Home:-1,End:1};
    if (!(e.key in steps)) return;
    e.preventDefault();
    splitAt = clamp(splitAt + steps[e.key],0,1);
    showDivider(position());
  };
  $('compare').onclick = () => {
    $('compare').setAttribute('aria-pressed',compare = !compare);
    draw();
  };
  $('in').onclick = () => zoom(scale*1.25);
  $('out').onclick = () => zoom(scale/1.25);
  $('zoom').onclick = () => zoom(1);
  $('fit').onclick = fit;
  $('full').onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await $('workspace').requestFullscreen();
    } catch { IF.notify('当前浏览器无法进入全屏模式'); }
  };
  // 只在适应窗口模式下重算倍率。手动缩放时重新裁定可见区域即可。
  new ResizeObserver(() => fitted ? fit() : draw()).observe(view);
  clear();
  IF.viewer = {show, clear, freeLargeImages};
})();
