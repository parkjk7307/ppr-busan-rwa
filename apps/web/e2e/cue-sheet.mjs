// 시연 대본 시간표(산출물/시연-대본-시간표.md)를 쓴다. make-video.mjs가 이어 붙인 영상을 만들 때마다 부르므로 시각이 늘 그 영상과 맞는다.
// - 시각: 이어 붙인 영상에서의 분:초 = 앞 장면들의 합친 영상 길이(ffprobe로 잰 값) + 장면 기록의 시각(그 장면 브라우저 영상의 시작부터의 초)
// - 화면에서 일어나는 일: 장면 기록의 시험 자막(step)과 시험이 실행한 명령($), 끝남, 보낸 신호. 모두 시험이 실제로 적은 것
// - 할 말: 시험 자막에 붙은 say(narration.ts). 원문 줄은 발표 자료 초안 B.3에 그 글자가 실제로 있는지 여기서 다시 확인하고, 없으면 〔원문에서 찾지 못함〕을 붙인다.
//   B.3에 꼭 맞는 줄이 없어 Claude가 적은 줄은 〔제안〕으로 보인다.
// - 결정적 순간(focus: 확대와 큰 자막)과 중계 서버 꺼짐·켜짐(server)도 줄로 적는다.
// - 4번 탭 3.3절의 쓰지 않는 말과 발표에서 하지 않는 말("막는다" D-11, "비용을 줄인다")이 표에 들어가면 알린다(make-video가 경고를 찍고 끝 코드 1).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { relative } from "node:path";

const FORBIDDEN = ["총점", "별점", "우량", "안전", "적합", "인증", "보증", "점수", "등급", "신뢰도", "막는다", "막습니다", "비용을 줄인다", "비용을 줄입니다"];

const mmss = (t) => { t = Math.max(0, Math.floor(t)); return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");
const shortCmd = (d) => d.replace(/^(\w+=\S+ )+/, "");

/**
 * @param {{ root: string, out: string, video: string, draft: string, scenes: { key: string, title: string, data: any }[], durations: number[], total: number }} o
 * @returns {{ rows: number, proposals: number, notFound: number, forbidden: string[] }}
 */
export function writeCueSheet(o) {
  const draftText = existsSync(o.draft) ? readFileSync(o.draft, "utf8").replace(/\*\*/g, "").replace(/`/g, "") : "";
  const mode = o.scenes.every((s) => s.data.mode === "human") ? "human" : o.scenes.some((s) => s.data.mode === "human") ? "mixed" : "fast";
  const modeText = { human: "사람 속도 녹화 모드(`pnpm demo:video`)", fast: "보통 시험(`pnpm e2e`, 빠름. 발표용은 `pnpm demo:video`로 다시 찍음)", mixed: "장면마다 다른 모드(다시 찍어야 함)" }[mode];
  let proposals = 0;
  let notFound = 0;
  const rows = [];
  const order = [];
  let offset = 0;
  for (const [i, s] of o.scenes.entries()) {
    order.push(`| ${i + 1} | ${cell(s.title)} | ${mmss(offset)} | ${mmss(o.durations[i])} |`);
    for (const e of s.data.events) {
      const at = mmss(offset + e.t);
      if (e.kind === "step") {
        const what = `${e.window && s.data.windows.length > 1 ? `[${e.window}] ` : ""}${e.title}`;
        let say = "—";
        if (e.say) {
          if (e.say.from === "제안") { say = `〔제안〕 ${e.say.text}`; proposals++; }
          else {
            const ok = draftText.includes(e.say.text);
            if (!ok) notFound++;
            say = `“${e.say.text}” (${e.say.from})${ok ? "" : " 〔원문에서 찾지 못함〕"}`;
          }
        }
        rows.push(`| ${at} | ${cell(s.title)} | ${cell(what)} | ${cell(say)} |`);
      } else if (e.kind === "cmd") {
        rows.push(`| ${at} | ${cell(s.title)} | 터미널 칸: \`$ ${cell(shortCmd(e.display))}\`${e.background ? " (뒤에서 계속 돎)" : ""} | (말을 이어 감) |`);
      } else if (e.kind === "exit" && !/relay-e2e/.test(e.display)) {
        rows.push(`| ${at} | ${cell(s.title)} | 터미널 칸: 명령 끝남 (${e.signal ? `신호 ${e.signal}` : `코드 ${e.code}`}, ${e.seconds.toFixed(1)}초) | — |`);
      } else if (e.kind === "focus") {
        const ok = draftText.includes(e.text);
        if (!ok) notFound++;
        rows.push(`| ${at} | ${cell(s.title)} | **확대와 큰 자막**${e.window && s.data.windows.length > 1 ? ` [${cell(e.window)}]` : ""}: “${cell(e.text)}” (${cell(e.from)}, ${(e.ms / 1000).toFixed(1)}초)${ok ? "" : " 〔원문에서 찾지 못함〕"}${e.note ? ` · 확대 영역 밖의 안내 문장을 덧그림: “${cell(e.note)}”` : ""} | (자막을 읽거나 잠깐 멈춤) |`);
      } else if (e.kind === "server") {
        rows.push(`| ${at} | ${cell(s.title)} | ${e.state === "off" ? "**중계 서버 꺼짐**: 중계 서버 로그 칸이 붉게 바뀜" : "중계 서버 다시 켜짐"} | — |`);
      } else if (e.kind === "signal") {
        rows.push(`| ${at} | ${cell(s.title)} | 터미널 칸: ${cell(e.target)}에 ${e.signal}를 보냄 | — |`);
      }
    }
    offset += o.durations[i];
  }
  const rel = (p) => relative(o.root, p);
  const md = `# 시연 대본 시간표

> **이 파일은 영상을 만들 때마다 새로 씁니다.** \`node apps/web/e2e/make-video.mjs\`(\`pnpm demo:video\`, \`pnpm e2e\`의 끝에서 부름)가 장면 기록(\`${rel(o.video).replace(/[^/]+$/, "")}*.터미널.json\`)에서 만듭니다. 손으로 고치지 않습니다. 할 말을 바꾸려면 \`apps/web/e2e/narration.ts\`를 고치고 다시 찍습니다.
>
> - 영상: \`${rel(o.video)}\` · 길이 ${mmss(o.total)} · 찍은 빠르기: ${modeText} · 만든 때 ${new Date().toISOString()}
> - **시각**은 이어 붙인 영상에서 그 일이 시작하는 분:초입니다. 할 말은 그 시각에 말하기 시작합니다.
> - **할 말**의 따옴표 글은 \`산출물/발표-자료-초안.md\` B.3·B.3-1(하이라이트)의 문장을 그대로 옮긴 것이고 괄호 안이 그 자리입니다. B.3의 "하는 일" 칸은 지시문 꼴이라 발표 때는 말하는 꼴로 바꿔 말합니다. 〔제안〕은 B.3에 꼭 맞는 줄이 없어 Claude가 적은 짧은 문장이라 팀이 확인해야 합니다.
> - 사람 속도 모드는 할 말 한 줄을 1초에 약 6.5글자로 말할 만큼(2.5~8초) 화면을 멈춥니다. "(말을 이어 감)"은 명령이 도는 동안 앞의 말을 이어 가는 자리입니다.
> - 장면 1의 주기(60초)가 끝나기를 기다리는 동안 터미널 칸에 남은 초가 실제로 찍힙니다. 기다리는 길이는 찍을 때마다 다릅니다.
> - "한 주기에 한 건"과 하이라이트 1은 D-11대로 "닫고 다시 올리면 그 흔적이 체인에 남아 드러난다"고 말합니다.
> - **확대와 큰 자막**은 영상을 만들 때 덧그린 것입니다(제품 화면에는 없음). 큰 자막은 발표 자료 초안 B.3·B.3-1의 주장 문장 그대로이고, 확대한 동안 화면 아래에 모의 띠를 덧그립니다.
> - 자료는 모두 모의이고, 서명은 시험용 지갑으로 해서 실제 지갑 앱의 승인 창은 나오지 않습니다.

## 장면 순서

| 순서 | 장면 | 시작 | 길이 |
|---|---|---|---|
${order.join("\n")}

## 시간표

| 시각 | 장면 | 화면에서 일어나는 일 | 할 말 |
|---|---|---|---|
${rows.join("\n")}
`;
  const forbidden = FORBIDDEN.filter((w) => md.includes(w));
  writeFileSync(o.out, md);
  return { rows: rows.length, proposals, notFound, forbidden };
}
