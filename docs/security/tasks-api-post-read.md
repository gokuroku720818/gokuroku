# 작업함 API 읽기를 POST 본문으로 옮기기 (M3)

## 왜

gokuroku 웹앱은 작업함(구글 시트) 목록을 오랫동안

```
GET https://script.google.com/macros/s/…/exec?limit=30&pw=<키>&t=<시각>
```

로 읽어 왔습니다. 이 `pw`는 `data/status.enc.json`을 여는 현황 키와 같은 값이라, URL에 실린
채로 브라우저 확장·프록시·Google 쪽 액세스 로그에 남을 수 있습니다(검토 보고서 `M3`).
쓰기(POST 본문 `pw`)는 원래부터 URL에 남지 않았습니다.

## 앱 쪽은 이미 준비되어 있습니다

- 앱은 목록 응답에 **`read_via: "post"`** 가 오면, 그 세션부터 읽기를
  `POST …/exec` + `text/plain` JSON 본문(`{"action":"list","limit":30,"pw":"…","t":…}`)으로 보냅니다.
- 표시가 없으면 예전 `GET ?pw=` 경로를 그대로 씁니다. 스크립트를 아직 고치지 않아도 앱은 지금과
  똑같이 동작합니다(백엔드 호환).
- POST 읽기가 실패하면 그 세션은 다시 `GET` 경로로 돌아갑니다. 앱이 멈추지 않습니다.

즉 **남은 일은 Apps Script 한 곳**입니다. `Pickle Office 작업함 API` 프로젝트를 열어 아래 두 곳을
고치고, 배포 → **새 버전**으로 게시하면 다음 방문부터 URL에서 비밀번호가 사라집니다.

## 1) `doGet` 성공 응답에 표시를 더한다

목록을 돌려주는 곳(대략 `return json({ ok: true, tasks: … })`)에 키 하나만 추가합니다.

```javascript
return json({ ok: true, tasks: rows, read_via: "post" });
```

## 2) `doPost`에 읽기 분기를 더한다

`doPost(e)`에서 본문을 파싱한 객체(예: `body`)가 있고 **비밀번호 검증을 통과한 뒤**, 시트에 쓰는
처리보다 앞에 넣습니다.

```javascript
if (String(body.action || "") === "list") {
  return doGet({ parameter: { pw: body.pw, limit: String(body.limit || 30) } });
}
```

`doGet`이 `e.parameter`에서 `pw`·`limit`을 읽으므로 목록 만드는 코드를 다시 쓰지 않아도 됩니다.
(`doGet`이 응답을 `TextOutput`으로 돌려주므로 `doPost`에서 그대로 `return` 하면 됩니다.)

## 확인

1. 앱을 새로 열고 작업함(📋) 목록이 그대로 보이는지 본다.
2. 브라우저 개발자도구 → Network에서 `…/exec` 요청이 **POST**이고 주소에 `pw=`가 없는지 본다.
   (세션마다 첫 목록 한 번은 `read_via`를 확인하려고 GET으로 나갈 수 있습니다.)
3. 목록이 비고 `unauthorized`가 보이면: 스크립트의 비밀번호 검증 순서(검증 → 분기)와
   배포 버전(웹 앱 실행 권한)을 확인한다.

## 되돌리기

- 스크립트에서 두 곳을 지우고 이전 버전으로 배포하면 앱은 자동으로 `GET ?pw=` 경로로 돌아갑니다.
- 스크립트를 되돌린 채 앱이 POST 읽기를 계속 보내는 일은 없습니다. 앱은 세션마다 `read_via`
  표시를 새로 확인하고, 표시가 없으면 POST를 보내지 않습니다.
