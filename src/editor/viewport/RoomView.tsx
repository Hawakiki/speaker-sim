/**
 * 3D 방 그리기: 반투명 벽 (안쪽 면만 — 카메라 쪽 벽은 뒤면이라 저절로 안 보임), 모서리 선, 바닥.
 * 모든 메시는 raycast 를 끈다 → 스피커 고르기·끌기·라이브러리 놓기를 막지 않는다 (pick.ts 는 장면 기하로 고름).
 * Bounds 밖에 두어 카메라 맞춤 (F) 범위에도 들어가지 않는다.
 */
import { useEffect, useMemo } from 'react'
import { BackSide, BoxGeometry, DoubleSide, EdgesGeometry } from 'three'
import type { RoomSpec } from '../../scene/types'
import type { EditorColors } from './colors'

const noRaycast = () => null

export function RoomView(p: { room: RoomSpec; colors: EditorColors }) {
  const { size, origin } = p.room
  const center: [number, number, number] = [origin[0] + size[0] / 2, origin[1] + size[1] / 2, origin[2] + size[2] / 2]
  const edges = useMemo(() => {
    const box = new BoxGeometry(size[0], size[1], size[2])
    const e = new EdgesGeometry(box)
    box.dispose()
    return e
  }, [size])
  useEffect(() => () => edges.dispose(), [edges])
  return (
    <group position={center}>
      <mesh raycast={noRaycast} renderOrder={-1}>
        <boxGeometry args={[size[0], size[1], size[2]]} />
        <meshBasicMaterial color={p.colors.roomWall} transparent opacity={0.1} side={BackSide} depthWrite={false} />
      </mesh>
      <lineSegments geometry={edges} raycast={noRaycast}>
        <lineBasicMaterial color={p.colors.roomEdge} transparent opacity={0.8} />
      </lineSegments>
      <mesh raycast={noRaycast} rotation={[-Math.PI / 2, 0, 0]} position={[0, -size[1] / 2 + 0.001, 0]} renderOrder={-1}>
        <planeGeometry args={[size[0], size[2]]} />
        <meshBasicMaterial color={p.colors.roomFloor} transparent opacity={0.35} side={DoubleSide} depthWrite={false} />
      </mesh>
    </group>
  )
}
