/**
 * 인스펙터의 혼 구역: 드라이버 앞 혼 (달기·떼기·값) 과 혼 통로 값, 구간 편집 (고급).
 * 정보만 보여 준다 — "가장 좋은 혼" 을 찾아 주는 자동 설계는 넣지 않는다 (플레이어 몫).
 */
import { useMemo } from 'react'
import { DRIVER_HORN_PRESETS, HORN_PASSAGE_PRESETS } from '../../scene/hornPresets'
import type { DriverConnector, HornConnector, HornProfile, HornSectionProfile, HornSpec, SpeakerScene } from '../../scene/types'
import { EditorHelpTip } from '../help/EditorHelpTip'
import { attachDriverHorn, detachDriverHorn, editHornSpec, hornBlockReason, updateDriverHorn, updateHornPassage, type HornPatch } from '../ops'
import { CheckField, FieldGroup, NumberField, ReadoutField, SelectField } from '../panels/fields'
import { DEG, formatNumber, MM, NONE } from '../panels/units'
import { hornWarnings } from '../problems'
import { HORN_PROFILE_TEXT, matchDriverHornPreset, matchPassagePreset, USES_COVERAGE } from './profiles'
import { COVERAGE_RANGE, DEFAULT_HYPERBOLIC_T, HORN_PROFILES, sectionSpans } from './section'
import { addSection, moveSection, removeSection, toSections, toSimple, updateSection, type SectionPatch } from './sections'

type Apply = (fn: (s: SpeakerScene) => SpeakerScene, label: string, mergeKey?: string) => void

/** 버튼 동작: 실패는 상태 줄이 이미 알림 */
function act(f: () => void) {
  try {
    f()
  } catch {
    // apply 가 상태 줄에 이유를 보여 줌
  }
}

const PROFILE_OPTIONS = HORN_PROFILES.map((p) => ({ value: p, label: HORN_PROFILE_TEXT[p].label }))

const SECTION_LABEL: Readonly<Record<HornSectionProfile, string>> = {
  straight: '곧은 관',
  conical: '원뿔',
  exponential: '지수',
  hyperbolic: '쌍곡',
}
const SECTION_OPTIONS = (Object.keys(SECTION_LABEL) as HornSectionProfile[]).map((p) => ({ value: p, label: SECTION_LABEL[p] }))

// ---------------------------------------------------------------------------
// 드라이버 앞 혼
// ---------------------------------------------------------------------------

/** 드라이버 인스펙터의 "혼" 구역 (+ 압축 드라이버 정보) */
export function DriverHornSection(p: { scene: SpeakerScene; connector: DriverConnector; apply: Apply }) {
  const c = p.connector
  const ap = p.apply
  const model = p.scene.driverModels.find((m) => m.id === c.modelId)
  const warnings = useMemo(() => hornWarnings(p.scene).filter((w) => w.connectorId === c.id), [p.scene, c.id])
  const blocked = hornBlockReason(p.scene, c)
  const h = c.horn
  const presetValue = h ? (matchDriverHornPreset(h) ?? 'custom') : 'none'
  const cmp = model?.compression
  return (
    <FieldGroup legend="혼" help="hornConcept">
      {cmp && model && (
        <ReadoutField label="압축 드라이버" help="compressionDriver">
          출구 ⌀{formatNumber(cmp.exitDiameter * 1000, 1)} mm · 압축 챔버 {formatNumber(cmp.chamberVolume * 1e6, 1)} cm³
        </ReadoutField>
      )}
      {cmp && model && (
        <ReadoutField label="압축비" help="compressionRatio">
          {formatNumber(model.ts.Sd / ((Math.PI * cmp.exitDiameter ** 2) / 4), 1)} : 1 (Sd {formatNumber(model.ts.Sd * 1e4, 1)} cm² ÷ 출구{' '}
          {formatNumber(((Math.PI * cmp.exitDiameter ** 2) / 4) * 1e4, 2)} cm²)
        </ReadoutField>
      )}
      {warnings.map((w) => (
        <p key={w.message} className="ed-horn-note" role="note">
          ⓘ {w.message}
        </p>
      ))}
      {blocked && !h ? (
        <p className="ed-muted">{blocked}</p>
      ) : (
        <SelectField
          label="혼 종류"
          help="hornPreset"
          value={presetValue}
          options={[
            ...(h ? [] : [{ value: 'none', label: '혼 없음 (맨 배플)' }]),
            ...DRIVER_HORN_PRESETS.map((x) => ({ value: x.id, label: x.label })),
            ...(presetValue === 'custom' ? [{ value: 'custom', label: '직접 고침' }] : []),
          ]}
          onChange={(v) => {
            const pr = DRIVER_HORN_PRESETS.find((x) => x.id === v)
            if (pr) ap((s) => attachDriverHorn(s, c.id, pr.horn), h ? `혼을 ${pr.label} 로 바꿨습니다` : `${pr.label} 을(를) 달았습니다`)
          }}
        />
      )}
      {h && (
        <>
          <HornSpecFields
            spec={h.spec}
            onPatch={(patch, label) => ap((s) => updateDriverHorn(s, c.id, patch), label)}
            onEdit={(fn, label) => ap((s) => editHornSpec(s, c.id, fn), label)}
          />
          <NumberField
            label="돌출 길이"
            help="hornProtrusion"
            value={h.protrusion}
            unit={MM}
            min={0}
            max={h.spec.length * 1000}
            step={5}
            digits={1}
            onCommit={(v) => ap((s) => updateDriverHorn(s, c.id, { protrusion: v }), '혼 돌출 길이를 바꿨습니다')}
          />
          <p className="ed-muted">
            {h.protrusion === 0
              ? '입이 장착면과 같은 높이 — 혼 몸통과 드라이버가 상자 안에 듭니다.'
              : h.protrusion >= h.spec.length
                ? '혼 전체가 상자 밖에 나와 있고, 목이 장착면에 있습니다.'
                : `혼의 ${formatNumber((h.protrusion / h.spec.length) * 100, 0)} % 가 상자 밖에 나와 있습니다.`}
          </p>
          <EditorHelpTip topic="hornDetach">
            {(t) => (
              <div className="ed-actions">
                <button type="button" onClick={() => act(() => ap((s) => detachDriverHorn(s, c.id), '혼을 뗐습니다'))}>
                  혼 떼기
                </button>
                {t.button}
                {t.panel}
              </div>
            )}
          </EditorHelpTip>
        </>
      )}
    </FieldGroup>
  )
}

// ---------------------------------------------------------------------------
// 혼 통로
// ---------------------------------------------------------------------------

/** 혼 통로 인스펙터 값 (형상·목·입·길이·덮는 각·T + 접음) */
export function HornPassageFields(p: { connector: HornConnector; apply: Apply }) {
  const c = p.connector
  const ap = p.apply
  const presetValue = matchPassagePreset(c.spec) ?? 'custom'
  return (
    <FieldGroup legend="혼 통로" help="hornConcept">
      <SelectField
        label="혼 종류"
        help="hornPreset"
        value={presetValue}
        options={[
          ...HORN_PASSAGE_PRESETS.map((x) => ({ value: x.id, label: x.label })),
          ...(presetValue === 'custom' ? [{ value: 'custom', label: '직접 고침' }] : []),
        ]}
        onChange={(v) => {
          const pr = HORN_PASSAGE_PRESETS.find((x) => x.id === v)
          if (pr) ap((s) => editHornSpec(s, c.id, () => pr.spec), `혼 통로를 ${pr.label} 로 바꿨습니다`)
        }}
      />
      <HornSpecFields
        spec={c.spec}
        onPatch={(patch, label) => ap((s) => updateHornPassage(s, c.id, patch), label)}
        onEdit={(fn, label) => ap((s) => editHornSpec(s, c.id, fn), label)}
      />
      <CheckField
        label="접음 (상자 안에 꺾어 넣음)"
        help="hornFolded"
        checked={c.spec.folded === true}
        onChange={(v) => ap((s) => updateHornPassage(s, c.id, { folded: v }), v ? '혼 통로를 접었습니다' : '혼 통로를 폈습니다')}
      />
    </FieldGroup>
  )
}

// ---------------------------------------------------------------------------
// 공통 값
// ---------------------------------------------------------------------------

interface SpecFieldsProps {
  readonly spec: HornSpec
  readonly onPatch: (p: HornPatch, label: string) => void
  readonly onEdit: (fn: (s: HornSpec) => HornSpec, label: string) => void
}

function HornSpecFields(p: SpecFieldsProps) {
  const s = p.spec
  const sectioned = s.sections !== undefined && s.sections.length > 0
  const cov = s.coverage
  return (
    <>
      <SelectField<HornProfile>
        label={sectioned ? '대표 형상' : '형상'}
        help="hornProfile"
        value={s.profile}
        options={PROFILE_OPTIONS}
        onChange={(profile) => p.onPatch({ profile }, '혼 형상을 바꿨습니다')}
      />
      <p className="ed-muted ed-horn-profile">{HORN_PROFILE_TEXT[s.profile].plain}</p>
      <NumberField
        label="목 지름"
        help="hornThroat"
        value={s.throatDiameter}
        unit={MM}
        min={1}
        max={3000}
        step={1}
        digits={1}
        onCommit={(v) => p.onPatch({ throatDiameter: v }, '혼 목 지름을 바꿨습니다')}
      />
      {sectioned ? (
        <>
          <ReadoutField label="입 크기" help="hornMouth">
            {formatNumber(s.mouthWidth * 1000, 1)} × {formatNumber(s.mouthHeight * 1000, 1)} mm (마지막 구간 끝)
          </ReadoutField>
          <ReadoutField label="길이" help="hornLength">
            {formatNumber(s.length * 1000, 1)} mm (구간 길이의 합)
          </ReadoutField>
        </>
      ) : (
        <>
          <FieldGroup legend="입 크기" help="hornMouth">
            <NumberField label="가로 (u)" value={s.mouthWidth} unit={MM} min={1} max={3000} step={5} digits={1} onCommit={(v) => p.onPatch({ mouthWidth: v }, '혼 입 가로를 바꿨습니다')} />
            <NumberField label="세로 (v)" value={s.mouthHeight} unit={MM} min={1} max={3000} step={5} digits={1} onCommit={(v) => p.onPatch({ mouthHeight: v }, '혼 입 세로를 바꿨습니다')} />
          </FieldGroup>
          <NumberField
            label="길이"
            help="hornLength"
            value={s.length}
            unit={MM}
            min={1}
            max={10000}
            step={5}
            digits={1}
            onCommit={(v) => p.onPatch({ length: v }, '혼 길이를 바꿨습니다')}
          />
        </>
      )}
      {USES_COVERAGE.includes(s.profile) && (
        <FieldGroup legend="덮는 각" help="hornCoverage">
          {(['가로', '세로'] as const).map((label, i) => (
            <NumberField
              key={label}
              label={label}
              value={cov?.[i] ?? 90}
              unit={DEG}
              min={COVERAGE_RANGE[0]}
              max={COVERAGE_RANGE[1]}
              step={5}
              digits={0}
              onCommit={(v) => {
                const next: [number, number] = [cov?.[0] ?? 90, cov?.[1] ?? 90]
                next[i] = v
                p.onPatch({ coverage: next }, '덮는 각을 바꿨습니다')
              }}
            />
          ))}
          {!cov && <p className="ed-muted">비워 둠 — 입 크기와 길이에서 계산합니다.</p>}
        </FieldGroup>
      )}
      {s.profile === 'hyperbolic' && !sectioned && (
        <NumberField
          label="T (쌍곡)"
          help="hornHyperbolicT"
          value={s.hyperbolicT ?? DEFAULT_HYPERBOLIC_T}
          unit={NONE}
          min={0}
          max={1}
          step={0.05}
          digits={2}
          onCommit={(v) => p.onPatch({ hyperbolicT: v }, '쌍곡 T 를 바꿨습니다')}
        />
      )}
      <SectionsEditor {...p} />
    </>
  )
}

// ---------------------------------------------------------------------------
// 구간 편집 (고급)
// ---------------------------------------------------------------------------

function SectionsEditor(p: SpecFieldsProps) {
  const s = p.spec
  const secs = s.sections ?? []
  const spans = sectionSpans(s)
  const edit = p.onEdit
  if (secs.length === 0)
    return (
      <EditorHelpTip topic="hornToSections">
        {(t) => (
          <div className="ed-actions">
            <button type="button" onClick={() => act(() => edit(toSections, '혼을 구간 혼으로 바꿨습니다'))}>
              구간 혼으로 바꾸기 (고급)
            </button>
            {t.button}
            {t.panel}
          </div>
        )}
      </EditorHelpTip>
    )
  const up = (i: number, patch: SectionPatch, label: string) => act(() => edit((x) => updateSection(x, i, patch), label))
  return (
    <details className="ed-horn-sections" open>
      <summary>구간 {secs.length}개 (고급)</summary>
      <FieldGroup legend="구간 편집" help="hornSections">
        <ol className="ed-horn-section-list">
          {secs.map((sec, i) => {
            const n = i + 1
            const step = i > 0 && sec.startWidth !== undefined
            const sp = spans[i]
            return (
              <li key={i}>
                <fieldset className="ed-group">
                  <legend>
                    구간 {n}: {SECTION_LABEL[sec.profile]} · 시작 {formatNumber(sp.start[0] * 1000, 0)}×{formatNumber(sp.start[1] * 1000, 0)} → 끝{' '}
                    {formatNumber(sp.end[0] * 1000, 0)}×{formatNumber(sp.end[1] * 1000, 0)} mm
                  </legend>
                  <SelectField<HornSectionProfile>
                    label="모양"
                    help="hornSectionProfile"
                    value={sec.profile}
                    options={SECTION_OPTIONS}
                    onChange={(profile) => up(i, { profile }, `구간 ${n} 모양을 바꿨습니다`)}
                  />
                  <NumberField
                    label="구간 길이"
                    help="hornSectionLength"
                    value={sec.length}
                    unit={MM}
                    min={0.1}
                    max={10000}
                    step={5}
                    digits={1}
                    onCommit={(v) => up(i, { length: v }, `구간 ${n} 길이를 바꿨습니다`)}
                  />
                  <FieldGroup legend={sec.profile === 'straight' ? '관 크기' : '끝 크기'} help="hornSectionEnd">
                    <NumberField label="가로" value={sec.endWidth} unit={MM} min={0.1} max={3000} step={5} digits={1} onCommit={(v) => up(i, { endWidth: v }, `구간 ${n} 끝 가로를 바꿨습니다`)} />
                    <NumberField label="세로" value={sec.endHeight} unit={MM} min={0.1} max={3000} step={5} digits={1} onCommit={(v) => up(i, { endHeight: v }, `구간 ${n} 끝 세로를 바꿨습니다`)} />
                  </FieldGroup>
                  {i > 0 && (
                    <CheckField
                      label="턱 · 확장실 (앞 구간 끝과 다른 크기에서 시작)"
                      help="hornSectionStep"
                      checked={step}
                      onChange={(v) =>
                        up(
                          i,
                          v ? { startWidth: spans[i - 1].end[0], startHeight: spans[i - 1].end[1] } : { startWidth: null },
                          v ? `구간 ${n} 에 턱을 넣었습니다` : `구간 ${n} 을 앞 구간에 매끈하게 이었습니다`,
                        )
                      }
                    />
                  )}
                  {step && sec.profile !== 'straight' && (
                    <FieldGroup legend="시작 크기" help="hornSectionStep">
                      <NumberField label="가로" value={sec.startWidth ?? sec.endWidth} unit={MM} min={0.1} max={3000} step={5} digits={1} onCommit={(v) => up(i, { startWidth: v }, `구간 ${n} 시작 가로를 바꿨습니다`)} />
                      <NumberField label="세로" value={sec.startHeight ?? sec.startWidth ?? sec.endHeight} unit={MM} min={0.1} max={3000} step={5} digits={1} onCommit={(v) => up(i, { startHeight: v }, `구간 ${n} 시작 세로를 바꿨습니다`)} />
                    </FieldGroup>
                  )}
                  {sec.profile === 'hyperbolic' && (
                    <NumberField
                      label="T (쌍곡)"
                      help="hornHyperbolicT"
                      value={sec.hyperbolicT ?? DEFAULT_HYPERBOLIC_T}
                      unit={NONE}
                      min={0}
                      max={1}
                      step={0.05}
                      digits={2}
                      onCommit={(v) => up(i, { hyperbolicT: v }, `구간 ${n} 의 T 를 바꿨습니다`)}
                    />
                  )}
                  <div className="ed-actions">
                    <button type="button" aria-label={`구간 ${n} 을 앞으로`} disabled={i === 0} onClick={() => act(() => edit((x) => moveSection(x, i, -1), `구간 ${n} 을 앞으로 옮겼습니다`))}>
                      ↑ 앞으로
                    </button>
                    <button type="button" aria-label={`구간 ${n} 을 뒤로`} disabled={i === secs.length - 1} onClick={() => act(() => edit((x) => moveSection(x, i, 1), `구간 ${n} 을 뒤로 옮겼습니다`))}>
                      ↓ 뒤로
                    </button>
                    <button type="button" aria-label={`구간 ${n} 뒤에 곧은 관 더하기`} onClick={() => act(() => edit((x) => addSection(x, i), `구간 ${n} 뒤에 곧은 관을 더했습니다`))}>
                      + 뒤에 더하기
                    </button>
                    <button type="button" className="ed-danger" aria-label={`구간 ${n} 지우기`} disabled={secs.length === 1} onClick={() => act(() => edit((x) => removeSection(x, i), `구간 ${n} 을 지웠습니다`))}>
                      지우기
                    </button>
                  </div>
                </fieldset>
              </li>
            )
          })}
        </ol>
        <div className="ed-actions">
          <button type="button" onClick={() => act(() => edit(toSimple, '구간을 없애고 단순 혼으로 돌렸습니다'))}>
            구간 없애기 (단순 혼으로)
          </button>
        </div>
      </FieldGroup>
    </details>
  )
}
