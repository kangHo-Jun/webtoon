"use client";

import { useState, useRef, useEffect } from "react";
import ChatPanel from "./components/ChatPanel";
import WebtoonViewer from "./components/WebtoonViewer";

export type Panel = {
  panel_number: number;
  image_url: string;
  dialogue: string[];
  narration: string;
  image_prompt: string;
  scene_description?: string;
  face_description?: string;
  character_name?: string;
  outfit?: string;
  character_expression?: string;
  camera_angle?: string;
  mood?: string;
  session_id?: string;
  loading?: boolean;
  status?: "done" | "gen" | "wait";
};

export type Phase = 0 | 1 | 2;

export type Style = {
  id: string;
  title: string;
  desc: string;
};

export const STYLES: Style[] = [
  { id: "k-webtoon", title: "한국 웹툰", desc: "세로 스크롤에 최적화된 컬러 채색 스타일" },
  { id: "anime", title: "일본 애니메이션", desc: "셀화풍 선 중심 표현" },
  { id: "comic", title: "미국 코믹스", desc: "굵은 잉킹과 하프톤" },
  { id: "cinematic", title: "시네마틱 만화", desc: "영화적 조명과 구도로 극적인 장면 연출" },
];

const STORY_SUGGESTIONS = [
  // K-Webtoon: modern Seoul romance + tech
  "나는 동네 자재상 사장이다. 새벽에 걸려온 전화 한 통으로 대형 건설사와 억대 계약을 따낸다. 공장까지 관계자들이 직접 찾아와 브리핑을 요청하고, 갑자기 전국구 자재 유통망을 갖춘 회사로 성장한다...",
  // Anime: isekai fantasy adventure
  "나는 창고에서 밤샘 재고 정리를 하다 깜빡 잠든다. 눈을 뜨니 벽돌, 시멘트, 철근이 사람처럼 말을 걸어온다. 이들과 함께 부실 공사 현장을 돌아다니며 문제를 해결하는 자재 히어로가 된다...",
  // Comic: superhero action
  "나는 무명 자재 유통업체 대표다. AI로 자재 가격을 예측하는 시스템을 만들었더니 예측이 족족 들어맞는다. 대형 건설사들이 줄줄이 연락해오고, 업계 뉴스에 내 이름이 오르내리기 시작한다...",
  // Cinematic: dark thriller noir
  "나는 새벽 배송 트럭을 모는 자재 기사다. 폭우 속 긴급 발주가 들어와 현장에 자재를 실어 나르는데, 알고 보니 그 현장은 무너지기 직전이었고 내 배송이 대형 사고를 막는다...",
];

export default function Home() {
  const [phase, setPhase] = useState<Phase>(0);
  const [selectedStyle, setSelectedStyle] = useState<Style | null>(null);
  const [panels, setPanels] = useState<Panel[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [characterDescription, setCharacterDescription] = useState("");
  const [characterImage, setCharacterImage] = useState("");
  const [selectedPanels, setSelectedPanels] = useState<number[]>([]);
  const [genProgress, setGenProgress] = useState({ current: 0, total: 0 });
  const [storyTitle, setStoryTitle] = useState("");
  const [sessionId, setSessionId] = useState("");

  // Story input state (lifted here so it persists across phases)
  const [story, setStory] = useState("");
  const [numPanels, setNumPanels] = useState(6);
  const [selfieFile, setSelfieFile] = useState<File | null>(null);
  const [selfiePreview, setSelfiePreview] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Refs to avoid stale closures in handleEdit
  const panelsRef = useRef<Panel[]>([]);
  const sessionIdRef = useRef("");
  useEffect(() => { panelsRef.current = panels; }, [panels]);
  useEffect(() => { sessionIdRef.current = sessionId; }, [sessionId]);

  const handleSelectStyle = (style: Style) => {
    setSelectedStyle(style);
    setPhase(1);
  };

  // addMsg callback ref — ChatPanel registers its addMsg function here
  const addMsgRef = useRef<
    | ((
        text: string,
        type?: "sys" | "progress" | "ai" | "storyboard" | "tool-call" | "tool-result",
        data?: unknown
      ) => void)
    | null
  >(null);

  // Pending generate — set true to kick off fetch after ChatPanel mounts
  const [pendingGenerate, setPendingGenerate] = useState(false);
  // Capture story/style/selfie at trigger time so the effect closure is stable
  const pendingFormRef = useRef<FormData | null>(null);

  const handleGenerate = () => {
    if (!story.trim()) return;
    const formData = new FormData();
    formData.append("story", story.trim());
    formData.append("num_panels", String(numPanels));
    if (selectedStyle) formData.append("style", selectedStyle.id);
    if (selfieFile) formData.append("selfie", selfieFile);
    pendingFormRef.current = formData;

    setPhase(2);
    setIsGenerating(true);
    setStoryTitle("Generating...");
    setPanels([]);
    setGenProgress({ current: 0, total: 0 });
    setPendingGenerate(true); // fires useEffect AFTER ChatPanel has mounted + registered addMsg
  };

  // Actual SSE fetch — runs after ChatPanel has mounted and registered addMsgRef.current
  useEffect(() => {
    if (!pendingGenerate) return;
    setPendingGenerate(false);
    const formData = pendingFormRef.current;
    if (!formData) return;

    const addMsg = (...args: Parameters<NonNullable<typeof addMsgRef.current>>) => addMsgRef.current?.(...args);
    const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL ?? "http://localhost:8000";

    const run = async () => {
      let panelsDoneCount = 0;
      let panelsTotalCount = 0;
      try {
      const res = await fetch(`${BACKEND}/generate/stream`, { method: "POST", body: formData });
      if (!res.body) throw new Error("No response body");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";

        for (const chunk of chunks) {
          if (!chunk.startsWith("data: ")) continue;
          const event = JSON.parse(chunk.slice(6));
          if (event.type === "status") {
            addMsg?.(event.message, "sys");
          } else if (event.type === "thought") {
            addMsg?.(`💭 ${event.content}`, "progress");
          } else if (event.type === "text") {
            if (event.content?.trim()) addMsg?.(event.content.trim(), "ai");
          } else if (event.type === "tool_call") {
            addMsg?.(event.name, "tool-call", { name: event.name, args: event.args ?? {} });
          } else if (event.type === "tool_result") {
            addMsg?.(event.name, "tool-result", { name: event.name, status: event.status, preview: event.preview ?? {} });
          } else if (event.type === "character") {
            setCharacterDescription(event.face_description ?? "");
            setCharacterImage(event.face_ref_image ?? "");
            addMsg?.("Character extracted from selfie", "progress");
          } else if (event.type === "storyboard") {
            setStoryTitle(event.title ?? "");
            setSessionId(event.session_id ?? "");
            if (!characterDescription && event.character_description) {
              setCharacterDescription(event.character_description);
            }
            const count = event.panel_count as number;
            const panelsMeta = event.panels_meta as Array<{
              panel_number: number;
              act?: string;
              dialogue?: string;
              character_names?: string[];
            }> | undefined;
            setPanels(Array.from({ length: count }, (_, i) => ({
              panel_number: i + 1,
              image_url: "",
              dialogue: panelsMeta?.[i]?.dialogue ? [panelsMeta[i].dialogue as string] : [],
              narration: panelsMeta?.[i]?.act ?? "",
              image_prompt: "",
              status: "gen" as const,
            })));
            panelsTotalCount = count;
            panelsDoneCount = 0;
            setGenProgress({ current: 0, total: count });
            addMsg?.("storyboard", "storyboard", {
              title: event.title,
              characters: event.characters ?? [],
              panels_meta: (event.panels_meta ?? []).map((p: { panel_number: number; act?: string; dialogue?: string; character_names?: string[] }) => ({
                panel_number: p.panel_number,
                act: p.act ?? "",
                dialogue: p.dialogue ?? "",
                character_names: p.character_names ?? [],
              })),
              panel_count: count,
            });
          } else if (event.type === "panel") {
            const p = event.panel as Panel;
            setPanels((prev) =>
              prev.map((x) =>
                x.panel_number === p.panel_number ? { ...p, status: "done" as const } : x
              )
            );
            // Track count outside updater to avoid React strict mode double-fire
            panelsDoneCount++;
            const next = panelsDoneCount;
            const total = panelsTotalCount;
            if (next === 1) {
              addMsg?.(`First panel ready \u2014 ${total - 1} more rendering...`, "progress");
            } else if (next === total) {
              addMsg?.(`All ${total} panels rendered`, "progress");
            } else if (next % 5 === 0) {
              addMsg?.(`${next}/${total} panels done`, "progress");
            }
            setGenProgress({ current: next, total });
          } else if (event.type === "error") {
            addMsg?.(event.message ?? "Generation failed", "sys");
            setIsGenerating(false);
          } else if (event.type === "done") {
            setSessionId(event.session_id ?? sessionId);
            // Don't set isGenerating=false here — the finally block after the loop handles it.
            // Setting it here causes a race: React batches this with panel updates,
            // so the completion effect sees 0 done panels.
          }
        }
      }
    } catch {
      // Keep whatever panels we have
    }

    setIsGenerating(false);
    }; // end run

    run();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingGenerate]);

  const handleEdit = async (panelNumber: number, instruction: string) => {
    setPanels((prev) =>
      prev.map((p) =>
        p.panel_number === panelNumber ? { ...p, status: "gen" as const, loading: true } : p
      )
    );

    try {
      const panel = panelsRef.current.find((p) => p.panel_number === panelNumber);
      const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL ?? "http://localhost:8000";
      const res = await fetch(`${BACKEND}/edit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          panel_number: panelNumber,
          instruction,
          session_id: panel?.session_id ?? sessionIdRef.current,
          scene_description: panel?.scene_description ?? "",
          face_description: panel?.face_description ?? characterDescription,
          outfit: panel?.outfit ?? "",
          character_expression: panel?.character_expression ?? "",
          camera_angle: panel?.camera_angle ?? "",
          mood: panel?.mood ?? "",
          dialogue: panel?.dialogue?.[0] ?? "",
          style: selectedStyle?.id ?? "k-webtoon",
        }),
      });
      const data = await res.json();

      let newUrl = data.image_url || "";
      if (newUrl && !newUrl.startsWith("data:")) {
        newUrl += (newUrl.includes("?") ? "&" : "?") + `t=${Date.now()}`;
      }

      setPanels((prev) =>
        prev.map((p) =>
          p.panel_number === panelNumber
            ? { ...p, image_url: newUrl, loading: false, status: "done" as const }
            : p
        )
      );
    } catch {
      setPanels((prev) =>
        prev.map((p) =>
          p.panel_number === panelNumber ? { ...p, loading: false, status: "done" as const } : p
        )
      );
    }
  };

  const handleReset = () => {
    setPhase(0);
    setSelectedStyle(null);
    setPanels([]);
    setIsGenerating(false);
    setCharacterDescription("");
    setCharacterImage("");
    setSelectedPanels([]);
    setGenProgress({ current: 0, total: 0 });
    setStoryTitle("");
    setSessionId("");
    setStory("");
    setNumPanels(6);
    setSelfieFile(null);
    setSelfiePreview(null);
  };

  const handleSelfie = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelfieFile(file);
    setSelfiePreview(URL.createObjectURL(file));
  };

  const donePanels = panels.filter((p) => p.status === "done").length;
  const activeStyle = selectedStyle ?? STYLES[0];

  return (
    <main style={{ height: "100vh", display: "flex", flexDirection: "column", background: "var(--bg)" }}>
      {/* Top Bar */}
      <div className="topbar">
        <div style={{ display: "flex", alignItems: "baseline" }}>
          <span className="topbar-logo" style={{ cursor: "pointer" }} onClick={handleReset}>
            대산<span>AI</span>
          </span>
          {phase === 0 && (
            <span className="topbar-sub">AI Webtoon Generator</span>
          )}
        </div>
        <div className="topbar-right">
          {selectedStyle && (
            <span className="badge badge-style">{selectedStyle.title}</span>
          )}
          {panels.length > 0 && genProgress.total > 0 && (
            <span className="badge badge-progress">
              {donePanels}/{genProgress.total}
            </span>
          )}
          {phase > 0 && (
            <button className="btn-reset" onClick={handleReset}>Reset</button>
          )}
        </div>
      </div>

      {/* Phase 0: Hero Landing */}
      {phase === 0 && (
        <div className="hero-page fade-in">
          <div>
            <div className="hero-title">대산<span>AI</span></div>
            <div className="hero-subtitle">Your fantasy, illustrated.</div>
          </div>
          <div className="hero-styles">
            {[STYLES.slice(0, 2), STYLES.slice(2, 4)].map((row, rowIndex) => (
              <div className={`hero-style-row hero-style-row-${rowIndex + 1}`} key={rowIndex}>
                {row.map((s) => {
                  const isSelected = activeStyle.id === s.id;
                  return (
                    <div
                      key={s.id}
                      className={`hero-style-card hero-style-card-${s.id}${isSelected ? " selected" : ""}`}
                      onClick={() => setSelectedStyle(s)}
                    >
                      {isSelected && <span className="hero-style-badge">추천</span>}
                      <span className="hero-style-title">{s.title}</span>
                      <span className="hero-style-desc">{s.desc}</span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="hero-style-action">
            <span className="hero-style-selection">{activeStyle.title} 선택됨</span>
            <button className="hero-style-start" onClick={() => handleSelectStyle(activeStyle)}>
              이 스타일로 시작
            </button>
          </div>
        </div>
      )}

      {/* Phase 1: Story Input */}
      {phase === 1 && (
        <div className="story-page fade-in">
          <div className="story-container">
            <button className="story-back" onClick={() => { setPhase(0); setSelectedStyle(null); }}>
              &larr; 스타일 다시 선택
            </button>

            <div className="story-heading">
              당신의 <span>상상</span>은?
            </div>

            <textarea
              className="story-textarea"
              rows={4}
              placeholder={"상상 스토리를 입력하세요...\n건축자재는 대산으로... 대산 Ai"}
              value={story}
              onChange={(e) => setStory(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  handleGenerate();
                }
              }}
              autoFocus
            />

            {/* Story suggestions */}
            <div className="story-suggestions">
              {STORY_SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  className="story-chip"
                  onClick={() => setStory(s)}
                >
                  {s.length > 100 ? s.slice(0, 100).trimEnd() + "..." : s}
                </button>
              ))}
            </div>

            <div className="panel-count-selector">
              <span className="panel-count-label">웹툰 컷 수</span>
              <div className="panel-count-options">
                {[6, 12, 16, 22].map((count) => (
                  <button
                    key={count}
                    type="button"
                    className={`panel-count-option${numPanels === count ? " selected" : ""}`}
                    aria-pressed={numPanels === count}
                    onClick={() => setNumPanels(count)}
                  >
                    {count}컷
                  </button>
                ))}
              </div>
            </div>

            {/* Selfie upload */}
            <div className="selfie-upload">
              <button
                className={`selfie-btn ${selfiePreview ? "has-image" : ""}`}
                onClick={() => fileRef.current?.click()}
              >
                {selfiePreview ? (
                  <img
                    src={selfiePreview}
                    alt="셀카"
                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                  />
                ) : (
                  <span>{"\uD83D\uDCF8"}</span>
                )}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={handleSelfie}
              />
              <div>
                <div
                  style={{
                    fontFamily: "var(--font-body)",
                    fontSize: "14px",
                    color: selfieFile ? "var(--success)" : "var(--dim)",
                    letterSpacing: "0.01em",
                  }}
                >
                  {selfieFile ? "주인공 셀카 등록 완료 \u2713" : "셀카 업로드 (선택 \u2014 당신이 주인공이 됩니다)"}
                </div>
                {selfieFile && (
                  <button
                    onClick={() => { setSelfieFile(null); setSelfiePreview(null); }}
                    style={{
                      background: "none",
                      border: "none",
                      color: "var(--dim)",
                      fontSize: "10px",
                      cursor: "pointer",
                      padding: 0,
                      fontFamily: "var(--font-mono)",
                    }}
                  >
                    {"\u2715"} 삭제
                  </button>
                )}
              </div>
            </div>

            {/* Generate button */}
            <button
              className="btn-cta btn-cta-primary"
              disabled={!story.trim()}
              onClick={handleGenerate}
            >
              웹툰 생성하기
            </button>
          </div>
        </div>
      )}

      {/* Phase 2+: Split Layout */}
      {phase === 2 && (
        <div className="split-layout fade-in">
          <ChatPanel
            panels={panels}
            isGenerating={isGenerating}
            selectedPanels={selectedPanels}
            userStory={story}
            genProgress={genProgress}
            onEdit={handleEdit}
            onSelectPanels={setSelectedPanels}
            addMsgRef={addMsgRef}
          />

          <div className="preview-panel">
            <WebtoonViewer
              panels={panels}
              isGenerating={isGenerating}
              selectedPanels={selectedPanels}
              onSelectPanels={setSelectedPanels}
              genProgress={genProgress}
              styleName={selectedStyle?.title ?? ""}
              storyTitle={storyTitle}
              characterImage={characterImage}
              userStory={story}
            />
          </div>
        </div>
      )}
    </main>
  );
}
