(function () {
  'use strict';

  var CFG = window.COUPON_CONFIG || {};
  var SESSION_KEY = 'couponSession';
  var state = { session: '', codePrefix: '', basket: [] }; // basket = このお会計で使用済みにしたクーポン
  var PREFIX_KEY = 'couponCodePrefix';
  var loose = function (v) { return String(v || '').normalize('NFKC').toUpperCase().replace(/[\s\-_ー－‐]/g, ''); };

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var ls = {
    get: function (k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} },
  };

  /* ---------- API ---------- */
  // Content-Type を付けない（text/plain）ことで、Apps Script が扱えない事前確認リクエストを避ける
  function post(body) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, CFG.TIMEOUT_MS || 25000) : null;
    return fetch(CFG.API_URL, {
      method: 'POST',
      body: JSON.stringify(body),
      redirect: 'follow',
      signal: ctrl ? ctrl.signal : undefined,
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).finally(function () { if (timer) clearTimeout(timer); });
  }

  function api(action, code) {
    return post({ action: action, code: code || '', session: state.session }).then(function (res) {
      if (!res.ok && res.error === 'AUTH') {
        logout('ログインの有効期限が切れたか、パスコードが変更されました。もう一度ログインしてください。');
        throw new Error('AUTH');
      }
      if (!res.ok) throw new Error(res.message || res.error || 'エラー');
      showWho(res.store);
      setPrefix(res.codePrefix);
      setInfo(res);
      return res;
    });
  }

  /* ---------- ログイン ---------- */
  function boot() {
    state.session = ls.get(SESSION_KEY);
    setPrefix(ls.get(PREFIX_KEY));
    if (!state.session) return showLogin('');
    busyMsg('接続しています…');
    api('ping').then(function () { showSearch(); }).catch(handleErr);
  }

  function showWho(store) {
    $('storeName').textContent = store ? store + '店' : '';
    $('logoutBtn').classList.toggle('hidden', !store);
    if (!store) $('sheetLink').classList.add('hidden'); // ログアウト中は管理シートのリンクを出さない
  }

  /** クーポン名と管理シートのリンク（ログイン後にGoogle側から受け取る） */
  function setInfo(res) {
    if (res.couponName) $('couponName').textContent = res.couponName;
    if (/^https:\/\/docs\.google\.com\//.test(res.sheetUrl || '')) {
      $('sheetLink').href = res.sheetUrl;
      $('sheetLink').classList.remove('hidden');
    }
  }

  function setPrefix(p) {
    if (typeof p !== 'string') return;
    state.codePrefix = p;
    ls.set(PREFIX_KEY, p);
    $('prefix').textContent = p;
    $('prefixNote2').textContent = p;
    $('prefix').classList.toggle('hidden', !p);
    $('prefixNote').classList.toggle('hidden', !p);
  }

  /** 入力に頭文字を補う（頭文字ごと打たれていたらそのまま） */
  function fullCode(input) {
    var v = String(input || '').normalize('NFKC').trim().toUpperCase();
    if (!state.codePrefix) return v;
    return loose(v).indexOf(loose(state.codePrefix)) === 0 ? v : state.codePrefix + v;
  }

  function showLogin(msg) {
    $('searchBox').classList.add('hidden');
    $('loginBox').classList.remove('hidden');
    $('result').innerHTML = '';
    $('loginMsg').textContent = msg || '';
    $('passInput').value = '';
    showWho('');
  }

  function logout(msg) {
    ls.del(SESSION_KEY);
    state.session = '';
    showLogin(msg || '');
  }

  $('logoutBtn').onclick = function () { logout('ログアウトしました。'); };

  $('loginBtn').onclick = function () {
    var passcode = $('passInput').value.trim();
    if (!passcode) { $('loginMsg').textContent = 'パスコードを入力してください。'; return; }
    $('loginBtn').disabled = true;
    $('loginMsg').textContent = '確認しています…';
    post({ action: 'login', passcode: passcode }).then(function (res) {
      $('loginBtn').disabled = false;
      if (res.ok) {
        state.session = res.session;
        ls.set(SESSION_KEY, res.session);
        showWho(res.store);
        setPrefix(res.codePrefix);
        setInfo(res);
        showSearch();
        return;
      }
      var msgs = {
        PASSCODE: 'パスコードが違います。',
        LOCKED: '間違いが続いたため、しばらくログインできません。15分ほど待ってから試してください。',
      };
      $('loginMsg').textContent = msgs[res.error] || ('ログインできませんでした：' + (res.message || res.error));
    }).catch(function (e) {
      $('loginBtn').disabled = false;
      $('loginMsg').textContent = '接続できませんでした。電波を確認してください。';
    });
  };
  $('passInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('loginBtn').click(); });

  function showSearch() {
    $('loginBox').classList.add('hidden');
    $('searchBox').classList.remove('hidden');
    $('code').value = ''; $('result').innerHTML = basketHtml(); $('code').focus();
    bindBasket();
  }
  window.showSearch = showSearch;

  /* ---------- レジ用バーコード（使用済みにしたあとだけ表示する） ---------- */
  var BARCODE_SRC = 'famipo3000.svg?v=1';
  function barcodeHtml(note) {
    return '<div class="barcode"><img src="' + BARCODE_SRC + '" alt="レジ用バーコード famipo3000">' +
      '<p>' + note + '</p></div>';
  }

  /* ---------- このお会計で使ったクーポンの集計（複数枚の併用） ---------- */
  var yen = function (n) { return Number(n || 0).toLocaleString('ja-JP') + '円'; };
  function basketTotal() { return state.basket.reduce(function (t, b) { return t + (b.amount || 0); }, 0); }
  function basketHtml() {
    if (!state.basket.length) return '';
    return '<div class="card basket"><p style="margin:0 0 6px;font-weight:700">このお会計で使用済みにしたクーポン</p>' +
      state.basket.map(function (b) { return '<p class="note" style="margin:2px 0">・' + esc(b.code) + '（' + yen(b.amount) + '）</p>'; }).join('') +
      '<p style="margin:10px 0 0;font-size:20px;font-weight:800">' + state.basket.length + '枚　合計 ' + yen(basketTotal()) + '引き</p>' +
      '<p class="note">スマレジでバーコードを<b>' + state.basket.length + '回</b>読み取り、割引が' + yen(basketTotal()) + 'になっているか確認してください。</p>' +
      '<button class="ghost" id="finishBtn">お会計完了（集計をリセット）</button></div>';
  }
  function bindBasket() {
    var b = $('finishBtn');
    if (b) b.onclick = function () { state.basket = []; showSearch(); };
  }

  /* ---------- 検索・使用済み ---------- */
  $('searchBtn').onclick = search;
  $('code').addEventListener('keydown', function (e) { if (e.key === 'Enter') search(); });

  function search() {
    var input = $('code').value.trim();
    if (!input) return;
    searchCode(fullCode(input));
  }

  function searchCode(code) {
    busy(true, '確認しています…');
    api('search', code).then(render).catch(handleErr);
  }
  window.searchCode = searchCode;

  function useCode(code) {
    busy(true, '使用済みにしています…');
    api('use', code).then(render).catch(handleErr);
  }

  function busy(on, text) {
    $('searchBtn').disabled = on;
    if (on) busyMsg(text);
  }
  function busyMsg(text) {
    $('result').innerHTML = '<div class="card"><p class="note">' + esc(text) + '</p></div>';
  }

  function render(r) {
    busy(false);
    var nextBtn = '<button class="ghost" onclick="showSearch()">次のコードを検索</button>';
    var html = '';

    if (r.result === 'unused') {
      html = '<div class="result ok"><div class="big">✓ 使えます（未使用）</div>' +
        '<div class="code">' + esc(r.code) + '</div>' +
        (r.shopWarning ? '<p>⚠ ' + esc(r.shopWarning) + '</p>' : '') +
        '<div class="confirm">［使用済みにする］を押してから、スマレジで割引を入力してください。</div>' +
        '<button class="use" id="useBtn">使用済みにする</button></div>' + nextBtn;
      $('result').innerHTML = html;
      $('useBtn').onclick = function () { this.disabled = true; useCode(r.code); };
      return;
    }
    if (r.result === 'done') {
      state.basket.push({ code: r.code, amount: r.amount || 0 });
      html = '<div class="result ok"><div class="big">✓ 使用済みにしました</div>' +
        '<div class="code">' + esc(r.code) + (r.amount ? '（' + yen(r.amount) + '）' : '') + '</div>' +
        '<p class="note">処理日時：' + esc(r.usedAt) + '</p>' +
        (r.shopifyOk ? '' : '<p>⚠ EC側の無効化は自動で再試行します（レジ作業はこのまま進めてOK）</p>') +
        '</div>' +
        barcodeHtml('このバーコードをスマレジで<b>1回</b>読み取ってください') +
        '<button class="primary" onclick="showSearch()">続けて別のクーポンを使う</button>' +
        basketHtml();
      $('result').innerHTML = html;
      bindBasket();
      return;
    } else if (r.result === 'used') {
      html = '<div class="result ng"><div class="big">✕ 使用済みです</div>' +
        '<div class="code">' + esc(r.code) + '</div>' +
        '<p>使用場所：' + esc(r.channel || '不明') + '</p>' +
        (r.usedAt ? '<p>使用日時：' + esc(r.usedAt) + '</p>' : '') +
        (r.order ? '<p>EC注文番号：' + esc(r.order) + '</p>' : '') +
        '<p>このクーポンは使えません。</p></div>' + nextBtn;
    } else if (r.result === 'ec_pending') {
      html = '<div class="result ng"><div class="big">✕ ECで使用済みです</div>' +
        '<div class="code">' + esc(r.code) + '</div>' +
        '<p>オンラインストアで直前に使われています。このクーポンは使えません。</p></div>' + nextBtn;
    } else if (r.result === 'disabled') {
      html = '<div class="result ng"><div class="big">✕ 使えません（' + esc(r.status) + '）</div>' +
        '<div class="code">' + esc(r.code) + '</div>' +
        '<p>このクーポンは現在使えない状態です。お客様には本部に確認する旨をお伝えください。</p></div>' + nextBtn;
    } else if (r.result === 'expired') {
      html = '<div class="result ng"><div class="big">✕ 期限切れです</div>' +
        '<div class="code">' + esc(r.code) + '</div>' +
        '<p>有効期限：' + esc(r.expires) + '</p>' +
        '<p>このクーポンは使えません。</p></div>' + nextBtn;
    } else if (r.result === 'notfound') {
      var sug = r.suggestions || [];
      html = '<div class="result warn"><div class="big">? 見つかりません</div>' +
        '<div class="code">' + esc(r.code) + '</div>' +
        '<p>入力ミスがないか確認してください（0とO、1とIなど）。</p>' +
        (sug.length ? '<p style="margin-top:12px;font-weight:700">もしかして：</p>' +
          sug.map(function (c, i) { return '<button class="suggest" data-i="' + i + '">' + esc(c) + '</button>'; }).join('') +
          '<p class="note">お客様のクーポンと同じコードか、必ず見比べてから選んでください。</p>' : '') +
        '</div>' + nextBtn;
      $('result').innerHTML = html;
      Array.prototype.forEach.call(document.querySelectorAll('.suggest'), function (b) {
        b.onclick = function () { searchCode(sug[Number(b.getAttribute('data-i'))]); };
      });
      return;
    } else if (r.result === 'busy') {
      html = '<div class="result warn"><div class="big">混み合っています</div>' +
        '<p>数秒待ってから、もう一度検索してください。</p></div>' + nextBtn;
    } else {
      return showSearch();
    }
    $('result').innerHTML = html;
  }

  function handleErr(e) {
    if (String(e && e.message) === 'AUTH') return;
    showError(e);
  }

  function showError(e) {
    busy(false);
    var msg = String((e && e.message) || e);
    if (e && e.name === 'AbortError') msg = '時間内に応答がありませんでした';
    $('result').innerHTML = '<div class="result warn"><div class="big">エラー</div>' +
      '<p>通信に失敗しました。電波を確認して、もう一度お試しください。</p>' +
      '<p class="note">' + esc(msg).slice(0, 200) + '</p></div>' +
      '<button class="ghost" onclick="showSearch()">戻る</button>';
  }

  boot();
})();
