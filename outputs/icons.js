// 与页面一起打包的线形图标。路径数据全部来自本文件。
(() => {
  const paths = {
    convert:'M3 8h17l-5-5m6 13H4l5 5',
    stitch:'M4 10V4a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6M4 14v6a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-6M2 12h3m4 0h6m4 0h3',
    grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    chip:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
    shield:'M12 2C9 4 6 5 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5c-2 0-5-1-8-3ZM8.5 11.5l2.4 2.4 4.8-5',
    help:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 4.6 2.5c-1.3.8-1.6 1.1-1.6 2.5M12 17h.01',
    layers:'m12 2 10 5.5L12 13 2 7.5ZM2 12l10 5.5L22 12M2 16.5 12 22l10-5.5',
    trash:'M3 6h18M9 6V3h6v3M5 6l1.1 14q0 1 1 1h9.8q1 0 1-1L19 6m-9 4v7m4-7v7',
    plus:'M5 12h14M12 5v14',minus:'M5 12h14',
    folder:'M2 18V6q0-2 2-2h5l2 3h9q2 0 2 2v9q0 2-2 2H4q-2 0-2-2ZM2 10h20',
    folderDown:'M2 18V6q0-2 2-2h5l2 3h9q2 0 2 2v9q0 2-2 2H4q-2 0-2-2ZM12 10v7m-3-3 3 3 3-3',
    upload:'M12 16V3M7 8l5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
    download:'M12 3v13m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
    spark:'M10 3q1 9 8 10-7 1-8 9-1-8-8-9 7-1 8-10ZM19 2v6m-3-3h6m-3 12v4m-2-2h4',
    image:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM3 17l5-5 4 4 5-6 4 5M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
    left:'m15 6-6 6 6 6',right:'m9 6 6 6-6 6',up:'m6 15 6-6 6 6',down:'m6 9 6 6 6-6',
    handle:'m8 8-4 4 4 4m8-8 4 4-4 4',split:'M12 2v20M9 5H4q-2 0-2 2v10q0 2 2 2h5M15 5h5q2 0 2 2v10q0 2-2 2h-5',
    fit:'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M7 8h10v8H7z',
    full:'M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6',
    code:'m7 6-5 6 5 6m10-12 5 6-5 6m-3-15-4 18',
    copy:'M9 9h12v12H9zM15 6V3H3v12h3',
    document:'M5 2h9l6 6v14H5zM14 2v6h6M9 13h7m-7 4h5',
    settings:'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M11 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm6 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm-6 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
    undo:'M3 11a9 9 0 1 1 2 7M3 4v7h7',
    vertical:'M12 2v20M7 7l5-5 5 5M7 17l5 5 5-5',horizontal:'M2 12h20M7 7l-5 5 5 5M17 7l5 5-5 5',
    link:'M9 7H7a5 5 0 0 0 0 10h2m6 0h2a5 5 0 1 0 0-10h-2M8 12h8',
    archive:'M5 3h14q2 0 2 2v15q0 1-1 1H4q-1 0-1-1V5q0-2 2-2ZM3 8h18m-9 3v6m-3-3 3 3 3-3',
    grip:'M9 5h.1M15 5h.1M9 12h.1M15 12h.1M9 19h.1M15 19h.1',
    close:'M6 6l12 12M6 18 18 6'
  };
  for (const root of [document, document.querySelector('#itemTemplate').content]) {
    for (const el of root.querySelectorAll('i[data-i]')) {
      const id = el.dataset.i;
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
        (id === 'grip' ? 3.4 : 1.8) + '" stroke-linejoin="round" stroke-linecap="round"><path d="' +
        paths[id] + '"/></svg>';
    }
  }
})();
