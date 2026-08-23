# Native engineering backlog

**Goal:** Bot, takımdaki mühendis gibi çalışır — Jira kartı, git history, CI, PR, merge.  
**Locks:** plan gate human · merge human · no auto-merge · `rpm` power-user kalır, daily path platform olur.

Related: `docs/bot-lifecycle.md` (product SoT).

---

## P0 — spec ve kanıt git’te yaşasın

- [x] **Plan dosyasını branch’e yaz**  
  `docs/plans/<KEY>.md` worktree’ye commit (`KEY: add implementation plan`). Plan `~/.replaceme` yanında git’te.

- [x] **PR body = spec excerpt**  
  Title/`SEM-123` + goal + acceptance + plan path. Generic “bot implemented ticket” yok.

- [ ] **Development link dogfood**  
  Commit/PR `SEM-123` ile Jira Development panelde görünsün. Kopuksa App/smart-commit’i düzelt; yeni yüzey icat etme.

- [ ] **Serve token refresh dogfood**  
  1h+ `serve` 401 basmasın (landed; bir gece koştur, kapat).

---

## P1 — Jira/GitHub sözleşmesi (`rpm` azalır)

- [x] **Transition = komut**  
  `[status].in_progress` eklendi. Kartı In Progress'e çekmek `rpm approve` yerine geçer; `rpm approve` de kartı In Progress'e taşır. `In Review` artık PR açılınca yazılıyor (review bitince değil), best-effort — board'da o transition yoksa run durmuyor.

- [x] **Jira comment incelir**  
  Spec zaten `enrichIssueAfterPlan` ile description + subtask'a yazılıyordu; duvar comment onun kopyasıydı. Artık kısa "plan ready" notu gidiyor (nereye yazıldı + nasıl onaylanır + branch'teki plan yolu). Enrich karta yazamazsa tam plan comment'i fallback kalıyor.

- [x] **CI asıl test**  
  `gh pr checks` wrapper eklendi; `pr_open`'da `ci_wait_sec` (default 600, 0=kapalı) kadar bekleniyor. Fail → `[status].blocked` + run `failed` (`rpm resume` CI'a tekrar bakar), Actions URL Jira error comment'inde ve PR review'unda. Pending timeout run'ı öldürmüyor, `gh` patlarsa gate atlanıyor.

- [x] **PR review native**  
  Zaten böyleydi: `draftPrReview` hep `event: "comment"`, `gh pr review --comment` ile gidiyor. Sahte approve yok. CODEOWNERS/required-check repo ayarı — kod işi değil.

---

## P2 — platform event (daemon hissi bitsin)

- [x] **Jira webhook (Forge sonra)**  
  `webhook_port` + `webhook_secret` (ikisi de yoksa dinlemiyor). `POST /jira`, `X-Hub-Signature` HMAC zorunlu, 202 hemen dönüyor. Webhook sadece tetikleyici: `pokeIssue` mevcut poll koduna gidiyor, poll de kapanmıyor. **Dogfood:** public URL + Jira admin'de webhook kaydı gerekiyor.

- [x] **Approve UI**  
  Kartı `[status].in_progress`'e çekmek onay yerine geçiyor (P1 #1) — Jira'nın kendi UI'ı approve UI oldu. `rpm approve` fallback duruyor. Forge button P3'te kalsın.

- [x] **Sprint native**  
  WIP=1 kısmı bitti: kart In Progress'e ancak lock alındıktan sonra taşınıyor, sıradaki ticket board'da çalışılıyor gibi görünmüyor; status-approve lock başkasındayken sessiz kalıyor (her poll'da "WIP limit" comment'i atmıyor). Parent story + subtask zaten `enrichIssueAfterPlan` ile kuruluyor. **Açık kalan:** bot hâlâ parent kartı implement ediyor, subtask bazında değil.

- [ ] **Hosted runner**  
  `serve` hostlab (veya bir agent). Laptop ops değil; PEM/OAuth orada.

---

## P3 — sonra

- [ ] Forge in-issue UI (Marketplace değil, kendi site)
- [x] Policy pack — `rpm doctor` artık her `github_repos` girdisi için branch protection'daki required check'leri ve CODEOWNERS'ı okuyor, plan yolunun gitignore'lanmadığını doğruluyor. Sadece rapor, ayar değiştirmiyor; yetki yoksa `warn` (fail değil).
- [ ] WIP>1 yalnızca CI+hosted runner sonra — CI bitti, hosted runner bekliyor
- [x] npm/GitHub Release — `files`/`publishConfig`/repository metadata + `v*` tag'inde publish eden release workflow'u (tag ile package.json versiyonu uyuşmazsa duruyor). **Kalan:** npm'de `replaceme` adı boş mu, ve `NPM_TOKEN` secret'ı.

---

## Yapma

- Auto-merge / deploy
- İkinci board, AI standup tiyatrosu
- Comment hell’i büyütmek
- Her şeyi Forge’da yeniden yazmak

---

## Done when (bu backlog)

Bir insan Jira’dan bot’a assign eder, kartta spec durur, PR’de aynı spec dosyası vardır, CI yeşil, Development panel dolu, merge insan. Daily `rpm` opsiyonel.