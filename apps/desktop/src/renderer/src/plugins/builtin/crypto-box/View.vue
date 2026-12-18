<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  CopyOutline,
  NAlert,
  NButton,
  NInput,
  NIcon,
  NSelect,
  NTabPane,
  NTabs,
  NTag
} from '@qizuo/ui'
import { useToolContext } from '@/composables/useCapability'
import { useToastStore } from '@/stores/toast'
import { copyText } from '@/utils/clipboard'
import {
  aesDecrypt,
  aesEncrypt,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  digest,
  generateRsaKeyPair,
  hexToBytes,
  hmacSha256,
  rsaDecrypt,
  rsaEncrypt,
  rsaSign,
  rsaVerify,
  type AesKeyBits,
  type DigestAlgo,
  type RsaBits,
  type RsaKeyPair
} from '@shared/toolkit/crypto'

const ctx = useToolContext()
const toast = useToastStore()

const tab = ref('aes')

/* --------------------------------- AES --------------------------------- */
const aesInput = ref('')
const aesPassword = ref('')
const aesBits = ref<AesKeyBits>(256)
const aesOutput = ref('')
const aesError = ref('')

const aesBitsOptions = [
  { label: 'AES-256（推荐）', value: 256 },
  { label: 'AES-128', value: 128 }
]

async function runAes(action: 'encrypt' | 'decrypt'): Promise<void> {
  aesError.value = ''
  aesOutput.value = ''
  const text = aesInput.value
  if (!text.trim()) {
    aesError.value = '请输入内容'
    return
  }
  try {
    aesOutput.value =
      action === 'encrypt'
        ? await aesEncrypt(text, aesPassword.value, aesBits.value)
        : await aesDecrypt(text, aesPassword.value)
    toast.success(action === 'encrypt' ? '加密完成' : '解密完成')
  } catch (err) {
    aesError.value = err instanceof Error ? err.message : '操作失败'
  }
}

/* --------------------------------- RSA --------------------------------- */
const keys = ref<RsaKeyPair[]>([])
const activeKeyId = ref('')
const rsaBits = ref<RsaBits>(2048)
const rsaInput = ref('')
const rsaSignature = ref('')
const rsaOutput = ref('')
const rsaError = ref('')
const rsaPublicKey = ref('')
const rsaPrivateKey = ref('')

const activeKey = computed(() => keys.value.find((k) => k.id === activeKeyId.value) ?? null)

const rsaBitsOptions = [
  { label: '2048 位（推荐）', value: 2048 },
  { label: '4096 位（更慢更安全）', value: 4096 }
]

async function loadKeys(): Promise<void> {
  try {
    const saved = await ctx.storage.get<RsaKeyPair[]>('rsa-keys')
    keys.value = Array.isArray(saved) ? saved : []
    if (!activeKeyId.value && keys.value.length > 0) activeKeyId.value = keys.value[0]?.id ?? ''
  } catch {
    keys.value = []
  }
}

function syncKeyFields(): void {
  const key = activeKey.value
  rsaPublicKey.value = key?.publicKey ?? ''
  rsaPrivateKey.value = key?.privateKey ?? ''
  rsaError.value = ''
}

async function persistKeys(): Promise<void> {
  try {
    await ctx.storage.set('rsa-keys', keys.value)
  } catch (err) {
    rsaError.value = err instanceof Error ? err.message : '保存密钥失败'
  }
}

async function generateKey(): Promise<void> {
  rsaError.value = ''
  try {
    const pair = await generateRsaKeyPair(rsaBits.value)
    keys.value = [pair, ...keys.value]
    activeKeyId.value = pair.id
    syncKeyFields()
    await persistKeys()
    toast.success('已生成并保存密钥对')
  } catch (err) {
    rsaError.value = err instanceof Error ? err.message : '生成密钥失败'
  }
}

async function removeKey(id: string): Promise<void> {
  keys.value = keys.value.filter((k) => k.id !== id)
  if (activeKeyId.value === id) {
    activeKeyId.value = keys.value[0]?.id ?? ''
    syncKeyFields()
  }
  await persistKeys()
}

async function runRsa(action: 'encrypt' | 'decrypt' | 'sign'): Promise<void> {
  rsaError.value = ''
  rsaOutput.value = ''
  const text = rsaInput.value
  if (!text.trim()) {
    rsaError.value = '请输入内容'
    return
  }
  try {
    if (action === 'encrypt') {
      rsaOutput.value = await rsaEncrypt(text, rsaPublicKey.value)
    } else if (action === 'decrypt') {
      rsaOutput.value = await rsaDecrypt(text, rsaPrivateKey.value)
    } else {
      rsaOutput.value = await rsaSign(text, rsaPrivateKey.value)
    }
    toast.success('操作完成')
  } catch (err) {
    rsaError.value = err instanceof Error ? err.message : '操作失败'
  }
}

async function runRsaVerify(): Promise<void> {
  rsaError.value = ''
  rsaOutput.value = ''
  if (!rsaInput.value.trim() || !rsaSignature.value.trim()) {
    rsaError.value = '请填写原文与签名'
    return
  }
  try {
    const ok = await rsaVerify(rsaInput.value, rsaSignature.value, rsaPublicKey.value)
    rsaOutput.value = ok ? '验签通过：签名有效，内容未被篡改' : '验签失败：签名与内容不匹配'
    toast.success(ok ? '验签通过' : '验签失败')
  } catch (err) {
    rsaError.value = err instanceof Error ? err.message : '验签失败'
  }
}

/* ------------------------------ 摘要与编码 ------------------------------ */
const digestInput = ref('')
const digestAlgo = ref<DigestAlgo>('SHA-256')
const digestOutput = ref('')
const digestError = ref('')
const hmacSecret = ref('')
const encodeMode = ref<'base64' | 'hex' | 'url'>('base64')
const encodeInput = ref('')
const encodeOutput = ref('')

const digestAlgoOptions = [
  { label: 'SHA-1', value: 'SHA-1' },
  { label: 'SHA-256（推荐）', value: 'SHA-256' },
  { label: 'SHA-384', value: 'SHA-384' },
  { label: 'SHA-512', value: 'SHA-512' }
]

const encodeModeOptions = [
  { label: 'Base64 编解码', value: 'base64' },
  { label: 'Hex 编解码', value: 'hex' },
  { label: 'URL 编解码', value: 'url' }
]

async function runDigest(): Promise<void> {
  digestError.value = ''
  digestOutput.value = ''
  try {
    const hex = await digest(digestInput.value, digestAlgo.value)
    digestOutput.value = hmacSecret.value
      ? `${hex}\n\nHMAC-SHA256: ${await hmacSha256(digestInput.value, hmacSecret.value)}`
      : hex
  } catch (err) {
    digestError.value = err instanceof Error ? err.message : '计算失败'
  }
}

function runEncode(): void {
  digestError.value = ''
  encodeOutput.value = ''
  try {
    const input = encodeInput.value
    if (encodeMode.value === 'base64') {
      encodeOutput.value = /^[A-Za-z0-9+/=\s]+$/.test(input.trim()) && input.trim().length > 0
        ? new TextDecoder().decode(base64ToBytes(input.trim()))
        : bytesToBase64(new TextEncoder().encode(input))
    } else if (encodeMode.value === 'hex') {
      encodeOutput.value = /^[0-9a-fA-F\s]+$/.test(input.trim()) && input.trim().length > 0
        ? new TextDecoder().decode(hexToBytes(input.trim()))
        : bytesToHex(new TextEncoder().encode(input))
    } else {
      encodeOutput.value = /%[0-9a-fA-F]{2}/.test(input)
        ? decodeURIComponent(input)
        : encodeURIComponent(input)
    }
  } catch (err) {
    digestError.value = err instanceof Error ? err.message : '编解码失败'
  }
}

/* --------------------------------- 通用 --------------------------------- */
async function copy(text: string, label = '结果'): Promise<void> {
  if (!text) return
  const ok = await copyText(text)
  if (ok) toast.success(`已复制${label}`)
  else toast.error('复制失败')
}

onMounted(() => {
  void loadKeys().then(syncKeyFields)
})
</script>

<template>
  <div class="crypto-tool">
    <n-tabs v-model:value="tab" type="line" animated class="crypto-tool__tabs">
      <!-- AES -->
      <n-tab-pane name="aes" tab="AES 对称加密">
        <div class="crypto-tool__pane">
          <n-input
            v-model:value="aesInput"
            type="textarea"
            :autosize="{ minRows: 5, maxRows: 10 }"
            spellcheck="false"
            placeholder="输入要加密 / 解密的文本"
            aria-label="AES 输入"
          />
          <div class="crypto-tool__row">
            <n-input
              v-model:value="aesPassword"
              type="password"
              show-password-on="click"
              placeholder="密码（口令）"
              aria-label="AES 密码"
              class="crypto-tool__grow"
            />
            <n-select
              v-model:value="aesBits"
              :options="aesBitsOptions"
              class="crypto-tool__select"
              aria-label="密钥长度"
            />
          </div>
          <div class="crypto-tool__actions">
            <n-button type="primary" @click="runAes('encrypt')">加密</n-button>
            <n-button @click="runAes('decrypt')">解密</n-button>
          </div>
          <n-alert v-if="aesError" type="error" :bordered="false" :title="aesError" />
          <div v-if="aesOutput" class="crypto-tool__out">
            <div class="crypto-tool__out-head">
              <span class="crypto-tool__label">结果</span>
              <n-button text size="tiny" @click="copy(aesOutput)">
                <template #icon>
                  <n-icon :size="14" :component="CopyOutline" />
                </template>
                复制
              </n-button>
            </div>
            <n-input :value="aesOutput" type="textarea" readonly :autosize="{ minRows: 3, maxRows: 8 }" />
          </div>
          <p class="qz-hint">
            AES-256-GCM + PBKDF2（21 万次迭代），密码错误会直接校验失败；密文为 Base64 的 QZ1 格式。
          </p>
        </div>
      </n-tab-pane>

      <!-- RSA -->
      <n-tab-pane name="rsa" tab="RSA 非对称">
        <div class="crypto-tool__pane">
          <div class="crypto-tool__section">
            <div class="crypto-tool__section-head">
              <span class="crypto-tool__label">密钥库（保存在本地，长期可用）</span>
              <div class="crypto-tool__row">
                <n-select
                  v-model:value="rsaBits"
                  :options="rsaBitsOptions"
                  size="small"
                  class="crypto-tool__select"
                  aria-label="密钥长度"
                />
                <n-button size="small" type="primary" @click="generateKey">生成密钥对</n-button>
              </div>
            </div>
            <ul v-if="keys.length > 0" class="crypto-tool__keys">
              <li
                v-for="k in keys"
                :key="k.id"
                class="crypto-tool__key"
                :class="{ 'is-active': k.id === activeKeyId }"
              >
                <button type="button" class="crypto-tool__key-main" @click="activeKeyId = k.id; syncKeyFields()">
                  <span class="crypto-tool__key-label">{{ k.label }}</span>
                  <n-tag size="tiny" :bordered="false">{{ k.bits }} 位</n-tag>
                </button>
                <n-button text size="tiny" @click="removeKey(k.id)">删除</n-button>
              </li>
            </ul>
            <p v-else class="qz-hint">还没有密钥，点击「生成密钥对」创建一把。</p>
          </div>

          <div class="crypto-tool__row">
            <n-input
              v-model:value="rsaInput"
              type="textarea"
              :autosize="{ minRows: 4, maxRows: 8 }"
              spellcheck="false"
              placeholder="输入明文（加密 / 签名）或密文（解密）"
              class="crypto-tool__grow"
              aria-label="RSA 输入"
            />
            <n-input
              v-model:value="rsaSignature"
              type="textarea"
              :autosize="{ minRows: 4, maxRows: 8 }"
              spellcheck="false"
              placeholder="签名（Base64，验签时填这里）"
              class="crypto-tool__grow"
              aria-label="RSA 签名"
            />
          </div>

          <div class="crypto-tool__actions">
            <n-button type="primary" @click="runRsa('encrypt')">公钥加密</n-button>
            <n-button @click="runRsa('decrypt')">私钥解密</n-button>
            <n-button @click="runRsa('sign')">私钥签名</n-button>
            <n-button @click="runRsaVerify">公钥验签</n-button>
          </div>

          <n-alert v-if="rsaError" type="error" :bordered="false" :title="rsaError" />

          <div class="crypto-tool__row">
            <div class="crypto-tool__grow">
              <span class="crypto-tool__label">公钥（PEM）</span>
              <n-input
                v-model:value="rsaPublicKey"
                type="textarea"
                :autosize="{ minRows: 3, maxRows: 6 }"
                spellcheck="false"
                placeholder="-----BEGIN PUBLIC KEY-----"
              />
            </div>
            <div class="crypto-tool__grow">
              <span class="crypto-tool__label">私钥（PEM）</span>
              <n-input
                v-model:value="rsaPrivateKey"
                type="textarea"
                :autosize="{ minRows: 3, maxRows: 6 }"
                spellcheck="false"
                placeholder="-----BEGIN PRIVATE KEY-----"
              />
            </div>
          </div>

          <div v-if="rsaOutput" class="crypto-tool__out">
            <div class="crypto-tool__out-head">
              <span class="crypto-tool__label">结果</span>
              <n-button text size="tiny" @click="copy(rsaOutput)">
                <template #icon>
                  <n-icon :size="14" :component="CopyOutline" />
                </template>
                复制
              </n-button>
            </div>
            <n-input :value="rsaOutput" type="textarea" readonly :autosize="{ minRows: 3, maxRows: 8 }" />
          </div>
          <p class="qz-hint">
            RSA-OAEP（SHA-256）：公钥加密私钥解密；签名用私钥、验签用公钥，签名填在右侧签名框。
          </p>
        </div>
      </n-tab-pane>

      <!-- 摘要与编码 -->
      <n-tab-pane name="digest" tab="摘要与编解码">
        <div class="crypto-tool__pane">
          <n-input
            v-model:value="digestInput"
            type="textarea"
            :autosize="{ minRows: 4, maxRows: 8 }"
            spellcheck="false"
            placeholder="输入要计算摘要的文本"
            aria-label="摘要输入"
          />
          <div class="crypto-tool__row">
            <n-select
              v-model:value="digestAlgo"
              :options="digestAlgoOptions"
              class="crypto-tool__select"
              aria-label="摘要算法"
            />
            <n-input
              v-model:value="hmacSecret"
              type="password"
              show-password-on="click"
              placeholder="HMAC 密钥（可选）"
              class="crypto-tool__grow"
              aria-label="HMAC 密钥"
            />
            <n-button type="primary" @click="runDigest">计算摘要</n-button>
          </div>
          <n-alert v-if="digestError" type="error" :bordered="false" :title="digestError" />
          <div v-if="digestOutput" class="crypto-tool__out">
            <div class="crypto-tool__out-head">
              <span class="crypto-tool__label">摘要</span>
              <n-button text size="tiny" @click="copy(digestOutput, '摘要')">
                <template #icon>
                  <n-icon :size="14" :component="CopyOutline" />
                </template>
                复制
              </n-button>
            </div>
            <n-input :value="digestOutput" type="textarea" readonly :autosize="{ minRows: 2, maxRows: 6 }" />
          </div>

          <div class="crypto-tool__section">
            <div class="crypto-tool__section-head">
              <span class="crypto-tool__label">编解码</span>
              <n-select
                v-model:value="encodeMode"
                :options="encodeModeOptions"
                size="small"
                class="crypto-tool__select"
                aria-label="编解码模式"
              />
            </div>
            <n-input
              v-model:value="encodeInput"
              type="textarea"
              :autosize="{ minRows: 3, maxRows: 6 }"
              spellcheck="false"
              placeholder="输入要编码 / 解码的文本"
              aria-label="编解码输入"
            />
            <n-button size="small" @click="runEncode">转换</n-button>
            <div v-if="encodeOutput" class="crypto-tool__out">
              <n-input :value="encodeOutput" type="textarea" readonly :autosize="{ minRows: 2, maxRows: 6 }" />
            </div>
          </div>
        </div>
      </n-tab-pane>
    </n-tabs>
  </div>
</template>

<style scoped>
.crypto-tool {
  display: flex;
  flex-direction: column;
  min-height: 100%;
}

.crypto-tool__pane {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s3);
  padding-top: var(--qz-s3);
}

.crypto-tool__row {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.crypto-tool__grow {
  flex: 1;
  min-width: 200px;
}

.crypto-tool__select {
  width: 160px;
}

.crypto-tool__actions {
  display: flex;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.crypto-tool__label {
  font-size: var(--qz-fs-xs);
  font-weight: 700;
  color: var(--qz-text-3);
  letter-spacing: 0.06em;
}

.crypto-tool__out {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
}

.crypto-tool__out-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.crypto-tool__section {
  display: flex;
  flex-direction: column;
  gap: var(--qz-s2);
  padding: var(--qz-s3);
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-md);
  background: var(--qz-surface);
}

.crypto-tool__section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s2);
  flex-wrap: wrap;
}

.crypto-tool__keys {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.crypto-tool__key {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--qz-s2);
  padding: 6px 10px;
  border: 1px solid var(--qz-border);
  border-radius: var(--qz-r-sm);
  background: var(--qz-surface-2);
}

.crypto-tool__key.is-active {
  border-color: var(--qz-primary);
  background: var(--qz-primary-weak);
}

.crypto-tool__key-main {
  display: flex;
  align-items: center;
  gap: var(--qz-s2);
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--qz-text);
  font-family: inherit;
  font-size: var(--qz-fs-md);
  text-align: left;
  cursor: pointer;
}

.crypto-tool__key-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
