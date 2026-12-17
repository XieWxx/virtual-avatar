import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision'

let segmenterPromise

async function getSegmenter() {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const files = await FilesetResolver.forVisionTasks('/segmentation')
      return ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: '/segmentation/selfie_segmenter.tflite', delegate: 'CPU' },
        runningMode: 'IMAGE',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      })
    })().catch(error => {
      segmenterPromise = null
      throw error
    })
  }
  return segmenterPromise
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => { URL.revokeObjectURL(url); resolve(image) }
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片无法读取，请换一张图片')) }
    image.src = url
  })
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('透明图片生成失败')), 'image/png')
  })
}

/** 在浏览器本地抠出人物，返回带透明通道的 PNG。 */
export async function removePortraitBackground(file) {
  if (!file?.type?.startsWith('image/')) throw new Error('请选择图片文件')
  const image = await loadImage(file)
  const segmenter = await getSegmenter()

  // 横向设定图通常由特写和多角度拼成，卡面取左侧特写。
  const sourceWidth = image.naturalWidth > image.naturalHeight * 1.4
    ? Math.round(image.naturalWidth * 0.39)
    : image.naturalWidth
  const sourceHeight = image.naturalHeight
  const scale = Math.min(1, 760 / Math.max(sourceWidth, sourceHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(sourceWidth * scale))
  canvas.height = Math.max(1, Math.round(sourceHeight * scale))
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('浏览器无法处理图片')
  context.drawImage(image, 0, 0, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height)

  const result = segmenter.segment(canvas)
  try {
    const mask = result.confidenceMasks?.[0]
    if (!mask) throw new Error('人物识别失败，请选择主体更清晰的图片')
    const confidence = mask.getAsFloat32Array()
    const maskCanvas = document.createElement('canvas')
    maskCanvas.width = mask.width
    maskCanvas.height = mask.height
    const maskContext = maskCanvas.getContext('2d')
    const pixels = maskContext.createImageData(mask.width, mask.height)
    let foregroundPixels = 0
    for (let index = 0; index < confidence.length; index++) {
      const confidenceValue = confidence[index]
      if (confidenceValue > 0.5) foregroundPixels++
      const offset = index * 4
      pixels.data[offset] = 255
      pixels.data[offset + 1] = 255
      pixels.data[offset + 2] = 255
      pixels.data[offset + 3] = Math.round(Math.max(0, Math.min(1, (confidenceValue - 0.15) / 0.7)) * 255)
    }
    if (foregroundPixels < confidence.length * 0.025) {
      throw new Error('没有识别到清晰的人物，请换一张角色人像')
    }
    maskContext.putImageData(pixels, 0, 0)
    const original = document.createElement('canvas')
    original.width = canvas.width
    original.height = canvas.height
    original.getContext('2d').drawImage(canvas, 0, 0)
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.imageSmoothingEnabled = true
    context.drawImage(maskCanvas, 0, 0, canvas.width, canvas.height)
    context.globalCompositeOperation = 'source-in'
    context.drawImage(original, 0, 0)
    context.globalCompositeOperation = 'source-over'
    const blob = await canvasToBlob(canvas)
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}-cutout.png`, { type: 'image/png' })
  } finally {
    result.close()
  }
}
