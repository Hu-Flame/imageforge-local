// 四张测试图全部在本机合成。固定随机种子以便重复比较压缩效果。
(() => {
  'use strict';
  const IF = globalThis.IF = globalThis.IF || {};
  const tau = 2 * Math.PI;
  const clamp = x => Math.max(0, Math.min(1, x));
  const mix = (a, b, f) => a + f * (b - a);
  function gradient(g, stops) {
    stops.forEach(([at, color]) => g.addColorStop(at, color));
    return g;
  }
  function circle(c, x, y, r, color) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, tau);
    c.fill();
  }

  // 分形山脊、渐变天空和反射纹理。以地平线为界，先绘制陆地再做波纹采样。
  function sunset(c) {
    const W = 1600, H = 1100, horizon = 668, sx = 1040, sy = 405;
    let seed = 11472;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const table = Float32Array.from({length: 65536}, random);
    function noise(u, v) {
      const x = Math.floor(u), y = Math.floor(v);
      const p = (y * 256 + x) & 65535;
      u -= x; v -= y;
      u = u * u * (3 - 2 * u);
      v = v * v * (3 - 2 * v);
      return mix(mix(table[p], table[(p + 1) & 65535], u),
        mix(table[(p + 256) & 65535], table[(p + 257) & 65535], u), v);
    }
    function texture(x, y) {
      return .51 * noise(x, y) + .26 * noise(x * 2.12, y * 2.12)
        + .14 * noise(x * 4.42, y * 4.42) + .09 * noise(x * 9.37, y * 9.37);
    }
    function haze(x, y, r, rgb, alpha) {
      c.fillStyle = gradient(c.createRadialGradient(x, y, 0, x, y, r), [
        [0, 'rgba(' + rgb + ',' + alpha + ')'], [1, 'rgba(' + rgb + ',0)']
      ]);
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    c.fillStyle = gradient(c.createLinearGradient(0, 0, 0, horizon), [
      [0, '#302665'], [.2, '#6851a3'], [.37, '#ce679d'], [.53, '#ff8968'],
      [.67, '#ffc764'], [.86, '#ffeeb1'], [1, '#ffe8a1']
    ]);
    c.fillRect(0, 0, W, horizon);
    haze(sx, sy, 620, '255,98,66', .74);
    const sky = c.getImageData(0, 0, W, horizon), pixels = sky.data;
    for (let y = 0; y < 510; y++) {
      const light = clamp(y / 400);
      for (let x = 0; x < W; x++) {
        // 远处的云层向消失点收拢，朝下的边缘受落日照亮。
        const u = x / 240, v = (y + (x - sx) ** 2 * .00014 * (1 - y / 530)) / (88 - y * .086);
        const n = texture(u, v) + .19 * texture(6 * u, 4.3 * v);
        const a = clamp((n - .58) * 6) * clamp(Math.abs(x - sx) / 420 + .22) * clamp((510 - y) / 135);
        if (!a) continue;
        const p = (x + W * y) * 4;
        const lit = clamp((.79 - n) * 4 + light * .55 - .25);
        pixels[p] = mix(pixels[p], mix(35 + 195 * light, 244 + 75 * light, lit), a);
        pixels[p+1] = mix(pixels[p+1], mix(29 + 26 * light, 84 + 92 * light, lit), a);
        pixels[p+2] = mix(pixels[p+2], mix(97 - 9 * light, 143 - 65 * light, lit), a);
      }
    }
    c.putImageData(sky, 0, 0);
    for (let i = 0; i < 360; i++) {
      const y = random() * 265;
      circle(c, W * random(), y, random() ** 3 * 1.35 + .4, 'rgba(255,235,214,' + .8 * (1 - y/265) + ')');
    }


    // 分段中点位移提供可控轮廓，表面再叠加不同尺度的明暗纹理与雪线。
    function ridge(points, roughness) {
      const heights = new Float32Array(W + 1);
      function divide(x, a, end, b) {
        if (end - x <= 1) { heights[x] = a; heights[end] = b; return; }
        const mid = (x + end) >>> 1;
        const y = (a + b) / 2 + (random() - .5) * Math.pow(end - x, .73) * roughness;
        divide(x, a, mid, y);
        divide(mid, y, end, b);
      }
      for (let i = 1; i < points.length; i++) divide(...points[i-1], ...points[i]);
      return heights;
    }
    function ground(edge, color, base = horizon) {
      c.fillStyle = color;
      c.beginPath(); c.moveTo(0, base);
      for (let i = 0; i <= W; i++) c.lineTo(i, edge[i]);
      c.lineTo(W, base); c.fill();
    }
    ground(ridge([[0,440],[400,340],[770,487],[916,429],[1035,499],[1190,446],
      [1370,342],[1600,422]], 1.2), '#ee816e');

    const rock = ridge([[0,288],[135,384],[223,343],[296,362],[383,266],[427,284],
      [505,212],[571,292],[612,270],[728,396],[814,437],[884,497],[942,475],
      [1040,557],[1156,482],[1230,448],[1310,376],[1351,411],[1477,325],[1600,360]], 1.36);
    const face = c.getImageData(0, 0, W, horizon);
    const at = x => rock[Math.max(0, Math.min(W, Math.floor(x)))];
    for (let x = 0; x < W; x++) {
      const sunDistance = Math.abs(x - sx);
      const side = x < sx ? 1 : -1;
      for (let y = Math.floor(rock[x]); y < horizon; y++) {
        const t = y - rock[x];
        const i = (y * W + x) * 4;
        const grain = texture(x / 49 + y / 83, y / 88);
        const u = x + (grain - .5) * Math.min(80, t) + (y - 275) * .31 * side;
        const v = texture((x - y * .5) / 15, (y + x * .45) / 49) + .17 * (noise((x+y*.59)/4, y/10) - .5);
        const slope = side * ((at(u + 27) - at(u - 27)) / 60 + (at(u + 4) - at(u - 4)) / 20);
        const light = clamp((slope + (v - .55) * 5 + (grain - .61) * 2) * 1.6);
        const ice = clamp((377 - y + (v - .51) * 233 + (grain - .5) * 116 - Math.abs(slope) * 41) / 20);
        const mist = clamp((y - 310) / 335) * .65 + .30 * clamp(1 - sunDistance / 395);
        face.data[i] = mix(mix(54, 194, light) + ice * (82 + 12 * light), 243, mist);
        face.data[i+1] = mix(mix(41, 67, light) + ice * (68 + 32 * light), 129, mist);
        face.data[i+2] = mix(mix(105, 101, light) + ice * (88 - 56 * light), 153, mist);
      }
    }
    c.putImageData(face, 0, 0);
    haze(sx, sy, 400, '255,171,81', .65);
    ground(ridge([[0,482],[288,392],[557,516],[700,486],[796,520],[1040,600],
      [1254,498],[1432,460],[1600,431]], .67), '#875091');
    haze(sx, sy + 65, 394, '255,137,107', .58);
    ground(ridge([[0,348],[328,476],[485,573],[775,628],[978,605],[1175,563],
      [1302,488],[1392,472],[1600,364]], .62), '#493977');
    haze(sx, sy + 40, 399, '255,119,95', .55);

    function pine(x, y, h, color) {
      const lean = (random() - .5) * h * .13;
      const r = h * (.08 + random() * .08);
      const n = 6 + Math.min(60, h * .22);
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(x, y);
      for (const d of [-1, 1]) {
        for (let k = 0; k <= n; k++) {
          const a = d === -1 ? 1 - k/n : k/n;
          const px = x + lean * (1-a);
          const py = y - h * (1-a*.88);
          const w = r * (.12 + .88 * a) * (.42 + random() * .79);
          c.lineTo(px + d * w * random() * .73, py);
          c.lineTo(px + d * w, py + w * .33);
        }
        c.lineTo(x + (d === -1 ? lean : 0), y - (d === -1 ? h : 0));
      }
      c.fill();
    }
    function woods(edge, height, color, base) {
      ground(edge, color, base);
      for (let x = 0; x < W; x += 1 + random() * height * .085) {
        let y = edge[Math.floor(x)];
        if (y < base) pine(x, y + 2, height * (.22 + random()), color);
      }
    }
    woods(ridge([[0,426],[135,454],[310,534],[565,602],[761,636],[1010,657],
      [1240,612],[1420,539],[1600,498]], .55), 11, '#262556', horizon);
    haze(sx, sy + 104, 427, '255,102,88', .40);
    woods(ridge([[0,469],[127,525],[316,615],[624,654],[914,687],[1180,661],
      [1414,593],[1600,519]], .39), 20, '#181a43', horizon);
    haze(sx, sy + 220, 245, '255,123,67', .30);

    haze(sx, sy, 305, '255,173,32', .92);
    haze(sx, sy, 179, '255,215,53', .87);
    haze(sx, sy, 115, '255,235,132', .86);
    circle(c, sx, sy, 75, '#fffed9');
    const water = c.getImageData(0, 0, W, H), rgba = water.data;
    for (let y = horizon; y < H; y++) {
      const dy = y - horizon, depth = dy / (H - horizon);
      for (let x = 0; x < W; x++) {
        const wave = noise(x / (15 + depth * 65), y / (1 + depth));
        const ripple = (wave - .5) * (5 + dy * .39) + (random() - .5) * (2 + dy * .039);
        const source = ((horizon - 1 - Math.abs(Math.round(dy * 1.16 + ripple))) * W + x) * 4;
        const i = (y * W + x) * 4;
        const shimmer = clamp((1 - Math.abs(x - sx) / (38 + dy * .45)) * (wave * wave * 1.6 + .16));
        const fade = .11 + depth * depth * .69;
        rgba[i+3] = 255;
        rgba[i] = mix(mix(rgba[source], 54, fade), 352, shimmer);
        rgba[i+1] = mix(mix(rgba[source+1], 35, fade), 210, shimmer);
        rgba[i+2] = mix(mix(rgba[source+2], 120, fade), 107, shimmer);
      }
    }
    c.putImageData(water, 0, 0);
    for (let i = 0; i < 460; i++) {
      const y = horizon + random() * (H - horizon);
      const x = sx + (random() + random() - 1) * ((y - horizon) * .5 + 51);
      c.fillStyle = 'rgba(255,241,164,' + random() ** 2 + ')';
      c.fillRect(x, y, random() * (y - horizon) * .075 + 2, random() * 2.4);
    }

    // 近岸的森林与远景拉开明度差，鸟群与云层提供细节参照。
    const bank = ridge([[0,691],[175,759],[310,832],[465,983],[640,1082],
      [920,1160],[1186,1083],[1399,989],[1600,845]], .72);
    woods(bank, 92, '#0a1026', H);
    for (const [x,h] of [[9,415],[78,311],[138,361],[217,238],[273,186],[361,155],
      [476,121],[1370,152],[1440,217],[1511,363],[1578,452]]) {
      pine(x, bank[x] + 26, h, '#0a1026');
    }
    c.fillStyle = '#211737';
    for (const [x,y,r] of [[782,257,15],[820,276,11],[866,240,21],[905,253,11],[936,227,9]]) {
      c.save(); c.translate(x,y); c.rotate(random() * .9 - .45); c.scale(r,r);
      c.beginPath(); c.moveTo(-1,-.4); c.quadraticCurveTo(-.32,-.45,0,-.06);
      c.quadraticCurveTo(.47,-.56,1,-.42); c.quadraticCurveTo(.41,-.36,0,.15);
      c.quadraticCurveTo(-.51,-.35,-1,-.4); c.fill(); c.restore();
    }
    const print = c.getImageData(0, 0, W, H);
    for (let i = 0; i < print.data.length; i += 4) {
      const grain = (random() + random() - 1) * 8;
      for (let j = 0; j < 3; j++) print.data[i+j] += grain;
    }
    c.putImageData(print, 0, 0);
  }

  // 按深度绘制三叶结的窄横截面，保留所有未覆盖像素的透明度。
  function knot(c) {
    const point = t => [
      512 + 132 * (Math.sin(t) + 2 * Math.sin(2*t)),
      570 + 132 * (Math.cos(t) - 2 * Math.cos(2*t)),
      -Math.sin(3*t)
    ];
    const strip = Array.from({ length: 1250 }, (_, i) => {
      const t = i / 1250 * tau;
      const [x, y, z] = point(t);
      const [nx, ny] = point(t + .001);
      return { x, y, z, a: Math.atan2(ny-y, nx-x) };
    });
    strip.sort((u,v) => u.z - v.z);
    for (const {x,y,z,a} of strip) {
      const r = 76 + z * 6;
      const hue = 235 + 41 * Math.sin(a * 2) + 10 * z;
      const light = clamp(.75 + z * .36 - y / 3300);
      const color = (offset, l) => 'hsl(' + (hue + offset) + ' 98% ' + (l * light) + '%)';
      c.save();
      c.translate(x, y);
      c.rotate(a);
      c.fillStyle = gradient(c.createLinearGradient(0, -r, 0, r), [
        [0,color(33,87)], [.09,color(34,50)], [.28,color(14,45)], [.56,color(0,66)],
        [.8,color(-18,84)], [.9,color(-28,100)], [1,color(-30,55)]
      ]);
      c.fillRect(-4.2, -r, 8.4, r*2);
      c.restore();
    }
  }

  // 大小字号、中文笔画和连续渐变便于观察缩放、色带和压缩失真。
  function poster(c) {
    c.fillStyle = '#ddff46';
    c.fillRect(0, 0, 1400, 960);
    c.fillStyle = '#141218';
    c.font = 'bold 52px Arial, sans-serif';
    c.fillText('01   /   字形与色彩', 60, 92);
    c.fillText('◯   ◐   ●', 1105, 92);
    c.fillRect(60, 136, 1280, 4);
    c.font = 'bold 576px Arial, sans-serif';
    c.fillText('Aa', 36, 621);
    c.font = 'bold 167px "Microsoft YaHei", sans-serif';
    c.fillText('光影', 966, 393);
    c.font = '58px monospace';
    c.fillText('0123456789', 966, 513);
    c.font = '32px "Microsoft YaHei", sans-serif';
    c.fillText('横竖撇捺  ·  细节测试', 966, 607);
    const spectrum = c.createLinearGradient(0, 0, 1400, 0);
    for (let i=0; i<=6; i++) spectrum.addColorStop(i/6, 'hsl(' + i * 60 + ' 100% 50%)');
    c.fillStyle = spectrum;
    c.fillRect(0, 710, 1400, 160);
    c.fillStyle = gradient(c.createLinearGradient(0, 0, 1400, 0), [[0,'#000'], [1,'#fff']]);
    c.fillRect(0, 870, 1400, 90);
  }

  function cat(c) {
    c.fillStyle = '#000';
    c.fillRect(0, 0, 512, 512);
    const shape = (path, color) => {
      c.fillStyle = color;
      c.fill(new Path2D(path));
    };
    shape('M 65 272 Q 52 31 95 72 L 174 131 Q 256 110 338 131 L 417 72 Q 460 31 447 272 C 474 480 38 480 65 272 Z', '#fff');
    circle(c, 172, 261, 37, '#000');
    circle(c, 340, 261, 37, '#000');
    circle(c, 181, 251, 11, '#fff');
    circle(c, 349, 251, 11, '#fff');
    shape('M 230 299 Q 227 288 256 288 Q 285 288 282 299 L 256 323 Z', '#000');
    c.lineWidth = 13;
    c.lineCap = 'round';
    c.stroke(new Path2D('M 195 340 Q 225 367 256 316 Q 287 367 317 340 M 52 305 L 111 319 M 56 360 L 110 349 M 460 305 L 401 319 M 456 360 L 402 349'));
  }

  IF.makeDemos = async function makeDemos() {
    const files = [];
    for (const [name, w, h, paint] of [
      ['暮色山湖', 1600, 1100, sunset],
      ['透明几何', 1024, 1024, knot],
      ['文字与渐变色卡', 1400, 960, poster],
      ['黑白猫咪', 512, 512, cat]
    ]) {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      try {
        paint(canvas.getContext('2d', {willReadFrequently: paint === sunset}));
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('演示图生成失败，请释放部分内存后重试');
        files.push(new File([blob], name + '.png', {type: 'image/png'}));
      } finally {
        canvas.width = canvas.height = 0;
      }
    }
    return files;
  };
})();

