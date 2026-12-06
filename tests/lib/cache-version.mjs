/* 캐시 버전 검증 공용 헬퍼 (Round 38).
 *
 * 버전 확인이 테스트마다 정규식을 따로 적고 있었다(`?v=` 긁기, `gc` 숫자만 뽑기, `CACHE_PREFIX + "v…"`).
 * 한 곳에서 파생해 두면 세 파일(index.html·sw.js·app.js)이 같은 버전을 가리키는지도 한 번에 본다.
 *   - `readCacheVersions()`: 지금 파일들이 가리키는 버전(에셋 `?v=` / gc 번호 / sw 캐시 번호)
 *   - `assertCacheVersions(assert, { minGc, minSw })`: 내려가지 않았는지 + 세 파일이 같은지
 */
import { readFile } from "node:fs/promises";

/* Round 70 — gc 번호와 서비스워커 캐시 번호의 정책 차이. 테스트·릴리스가 같은 숫자를 쓴다. */
export const SW_VERSION_OFFSET = 100;

export async function readCacheVersions(root = new URL("../../", import.meta.url)) {
  const [html, sw, app] = await Promise.all([
    readFile(new URL("index.html", root), "utf8"),
    readFile(new URL("sw.js", root), "utf8"),
    readFile(new URL("app.js", root), "utf8")
  ]);
  const assets = [...new Set([...html.matchAll(/\?v=([0-9a-z]+)/g)].map((m) => m[1]))];
  const cache = sw.match(/CACHE_PREFIX\s*\+\s*"(v[0-9]+)"/);
  const gc = assets.map((asset) => Number(String(asset).replace(/^.*?gc/, ""))).filter((n) => Number.isFinite(n));
  return {
    html,
    sw,
    app,
    assets,                       /* index.html 이 가리키는 버전들(보통 하나) */
    asset: assets[0] || "",
    gc: gc.length ? Math.max(...gc) : 0,
    swCache: cache ? cache[1] : "",
    swVersion: cache ? Number(cache[1].slice(1)) : 0
  };
}

/* 최소 버전 + 파일 간 일치 — 실패하면 assert 가 던진다. */
export async function assertCacheVersions(assert, { minGc = 0, minSw = 0, label = "" } = {}) {
  const v = await readCacheVersions();
  assert.ok(v.asset, `${label} index.html 에 ?v= 가 없습니다`);
  assert.equal(v.assets.length, 1, `${label} index.html 의 ?v= 가 하나가 아닙니다: ${v.assets.join(", ")}`);
  assert.ok(v.gc >= minGc, `${label} gc${minGc} 이상이어야 합니다: ${v.asset}`);
  assert.match(v.sw, new RegExp(`styles\\.css\\?v=${v.asset}`), `${label} sw.js 가 styles.css?v=${v.asset} 를 캐시하지 않습니다`);
  assert.match(v.sw, new RegExp(`app\\.js\\?v=${v.asset}`), `${label} sw.js 가 app.js?v=${v.asset} 를 캐시하지 않습니다`);
  assert.ok(v.swVersion >= minSw, `${label} sw 캐시를 v${minSw} 이상으로 올려야 합니다: ${v.swCache || "없음"}`);
  /* Round 70 — gc 와 sw 캐시 번호는 `gc + 100 = sw` 라는 정책 하나로 묶인다(예: gc142 ↔ v242).
     라운드마다 숫자를 테스트 6곳에 손으로 적으면 버전을 올릴 때마다 6곳을 고쳐야 하고, 한 곳을
     빠뜨리면 "세 파일이 같은 버전"만 보고 넘어간다. 쌍의 규칙은 여기 한 곳에 둔다. */
  assert.equal(v.swVersion, v.gc + SW_VERSION_OFFSET, `${label} 캐시 쌍이 정책(gc+${SW_VERSION_OFFSET}=sw)과 다릅니다: ${v.asset}/${v.swCache}`);
  /* 화면 스크립트 태그도 같은 버전이어야 한다 — app.js 만 올리고 태그를 두면 옛 스크립트가 돈다. */
  assert.match(v.html, new RegExp(`app\\.js\\?v=${v.asset}`), `${label} index.html 의 script 태그 버전이 다릅니다`);
  return v;
}
