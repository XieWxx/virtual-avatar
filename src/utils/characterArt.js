// 角色立绘统一解析（内置角色 c1~c6 与服务端 /holo-pack 资源一一对应）
export const CHAR_ART_MAP = {
  c1: '/holo-pack/assets/characters/mochi.png',
  c2: '/holo-pack/assets/characters/voxel.png',
  c3: '/holo-pack/assets/characters/blaze.png',
  c4: '/holo-pack/assets/characters/ripple.png',
  c5: '/holo-pack/assets/characters/saturn.png',
  c6: '/holo-pack/assets/characters/helios.png',
}

/**
 * 统一解析角色立绘地址：
 * 优先级：character.coverImage -> CHAR_ART_MAP[character.id] -> ''
 */
export function resolveCharacterArt(character) {
  if (!character) return ''
  const cover = typeof character.coverImage === 'string' ? character.coverImage.trim() : ''
  if (cover) return cover
  return CHAR_ART_MAP[character.id] || ''
}
