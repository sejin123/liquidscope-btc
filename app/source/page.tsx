"use client";
import { useState } from "react";
import { FileCode2, Download } from "lucide-react";
import files from "../../lib/source-list.json";

export default function Source() {
  const list = Object.entries(files),
    [index, choose] = useState(0);
  return (
    <main className="wrap">
      <div className="sourceHead">
        <div>
          <h1>LiquidScope 소스 코드</h1>
          <p>
            실제 기록 대조와 ALEPH 합성 오류 테스트를 포함한 전체
            프로젝트입니다.
          </p>
        </div>
        <div className="sourceActions">
          <a className="outline" href="/review">
            과제 4 심사
          </a>
          <a className="outline" href="/">
            대시보드
          </a>
          <a className="primary" href="/LiquidScope-source.zip" download>
            <Download size={16} />
            전체 소스 ZIP
          </a>
        </div>
      </div>
      <section className="card fileGrid">
        <div className="files" aria-label="파일 목록">
          {list.map(([name], i) => (
            <button
              key={name}
              onClick={() => choose(i)}
              aria-pressed={i === index}
            >
              <FileCode2 size={16} />
              {name}
            </button>
          ))}
        </div>
        <pre key={index} tabIndex={0}>
          <code>{list[index][1]}</code>
        </pre>
      </section>
      <footer>
        공개 데이터만 사용하며 API 키는 필요하지 않습니다. 로컬 실행 방법은
        README.md에 있습니다.
      </footer>
    </main>
  );
}
