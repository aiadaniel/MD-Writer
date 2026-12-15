<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useImagebedConfigStore } from '../../stores/imagebedConfig';
import { normalizeTauriError } from '../../services/tauri/client';
import { confirm } from '../../services/tauri/dialog';
import SettingsSwitch from './SettingsSwitch.vue';
import type { ImageBedProviderConfig, ImageBedPreset } from '../../services/tauri/imagebed';

const store = useImagebedConfigStore();

const selectedProviderId = ref<string | null>(null);
/** 编辑表单是否展开：保存成功后收起，点列表项重新展开，避免表单长期占屏。 */
const isEditingProvider = ref(false);
const isTesting = ref(false);
const testResult = ref<{ ok: boolean; url: string } | null>(null);
const newProviderCounter = ref(0);
const showAddForm = ref(false);
const addFormPresetId = ref('');

onMounted(() => {
  if (!store.isLoaded) {
    void store.load();
  }
});

const selectedProvider = computed<ImageBedProviderConfig | null>(
  () => store.providerById(selectedProviderId.value ?? '') ?? null,
);

const selectedPreset = computed<ImageBedPreset | null>(() => {
  if (!selectedProvider.value) return null;
  return store.presetById(selectedProvider.value.presetId) ?? null;
});

const global = computed(() => store.config.global);

/** 可用的 S3 预设（presetId 非空）。 */
const s3Presets = computed(() => store.presets.filter((p) => p.presetId));

/** 当前选中的 provider 是否为 S3。 */
const isS3Provider = computed(() => selectedProvider.value?.kind === 's3');

/** 后端类型标签（原始 kind 是内部枚举值，不适合直接展示）。 */
function kindLabel(kind: ImageBedProviderConfig['kind']): string {
  return kind === 's3' ? 'S3 兼容' : 'HTTP 图床';
}

function selectProvider(id: string) {
  selectedProviderId.value = id;
  isEditingProvider.value = true;
  testResult.value = null;
  void store.refreshCredentialStatus(id);
}

function addProvider() {
  const presetId = addFormPresetId.value;
  if (!presetId) return;
  newProviderCounter.value += 1;
  const id = `${presetId}-${Date.now()}-${newProviderCounter.value}`;
  store.addProviderFromPreset(presetId, id);
  selectProvider(id);
  showAddForm.value = false;
  addFormPresetId.value = '';
}

function deleteProvider(id: string) {
  if (selectedProviderId.value === id) {
    selectedProviderId.value = null;
    isEditingProvider.value = false;
  }
  store.removeProvider(id);
}

/** 删除前确认：删除会同时清掉该 Provider 的加密凭据，不可恢复。 */
async function handleDeleteProvider(id: string) {
  const provider = store.providerById(id);
  const name = provider?.name ?? id;
  const confirmed = await confirm(`确定删除图床 Provider「${name}」吗？其保存的凭据也会一并删除，不可恢复。`, {
    title: '删除确认',
    kind: 'warning',
    okLabel: '删除',
    cancelLabel: '取消',
  });
  if (!confirmed) return;
  deleteProvider(id);
}

/** 输入框里的密钥草稿：作为独立事实来源，避免保存/加载流程把刚输入的值抹掉。 */
const secretDraft = ref<Record<string, string>>({});

/** 显示用的密钥值：优先本次会话输入，其次配置里的值。 */
function secretValue(providerId: string): string {
  if (providerId in secretDraft.value) {
    return secretDraft.value[providerId] ?? '';
  }
  const provider = store.providerById(providerId);
  return provider?.s3?.secretAccessKey ?? '';
}

/** 输入即同步到 store 与草稿。 */
function updateSecret(providerId: string, value: string) {
  secretDraft.value = { ...secretDraft.value, [providerId]: value };
  store.updateProviderS3(providerId, { secretAccessKey: value });
}

/** 从事件里安全取输入值：模板内联表达式无法对 e.target 做类型收窄。 */
function inputValue(event: Event): string {
  const target = event.target as HTMLInputElement | HTMLSelectElement | null;
  return target?.value ?? '';
}

/** 当前 Provider 的凭据写入状态提示（成功/降级/待写入）。 */
const credentialHint = computed(() => {
  const provider = selectedProvider.value;
  if (!provider || provider.kind !== 's3') return '';
  const status = store.credentialStatusOf(provider.id);
  if (!status || status.key !== 'secretAccessKey') {
    return provider.s3?.secretAccessKey
      ? '尚未写入——点「保存配置」或让输入框失焦即可写入'
      : '';
  }
  if (status.stored === 'encrypted') {
    return '✓ 已加密保存到配置文件';
  }
  if (status.stored === 'saved') {
    return '✓ 已保存过密钥（本地加密配置）；如需更换请重新输入';
  }
  return `⚠ 凭据加密保存失败，暂以明文保留${status.error ? `（${status.error}）` : ''}`;
});

const credentialHintClass = computed(() => {
  const provider = selectedProvider.value;
  const status = provider ? store.credentialStatusOf(provider.id) : null;
  return status?.stored === 'plain' ? 'warn' : '';
});

/** 输入框失焦时先把配置落盘，再把密钥加密写入配置文件，避免密钥只存在于内存里。 */
async function persistSecret(providerId: string) {
  const provider = store.providerById(providerId);
  if (!provider || provider.kind !== 's3') return;
  const secret = secretDraft.value[providerId] ?? provider.s3?.secretAccessKey ?? '';
  if (!secret) return;
  // 草稿回填到配置，确保保存时携带最新值
  store.updateProviderS3(providerId, { secretAccessKey: secret });
  try {
    await store.save();
  } catch (error) {
    console.error('[Imagebed] 自动写入凭据失败:', error);
  }
}

async function handleTestUpload() {
  if (!selectedProvider.value) return;
  isTesting.value = true;
  testResult.value = null;
  try {
    const providerId = selectedProvider.value.id;
    // 自动启用 Provider（如果尚未启用）
    if (!selectedProvider.value.enabled) {
      store.updateProvider(providerId, { enabled: true });
    }
    // 草稿回填：确保本次输入框里的密钥一起提交
    const drafted = secretDraft.value[providerId];
    if (drafted) {
      store.updateProviderS3(providerId, { secretAccessKey: drafted });
    }
    // 先保存配置（内含凭据加密落盘），让 Rust 端能读到最新 Provider + 凭据
    await store.save();
    const { imagebedTestUpload } = await import('../../services/tauri/imagebed');
    const result = await imagebedTestUpload(providerId);
    testResult.value = result;
  } catch (err) {
    const normalized = normalizeTauriError(err);
    testResult.value = { ok: false, url: normalized.message };
  } finally {
    isTesting.value = false;
  }
}

async function handleSave() {
  try {
    await store.save();
    // 保存成功即收起编辑区；失败时保留表单，方便继续改
    isEditingProvider.value = false;
    testResult.value = null;
    showSaveStatus('✓ 已保存', true, 2500);
  } catch (error) {
    console.error('[Imagebed] 保存配置失败:', error);
    const detail = store.lastError ? `：${store.lastError}` : '';
    showSaveStatus(`✗ 保存失败${detail}`, false, 6000);
  }
}

/** 保存结果提示：成功短显后自动消失，失败停留久一点方便看清原因。 */
const saveStatus = ref<{ text: string; ok: boolean } | null>(null);
let saveStatusTimer: ReturnType<typeof setTimeout> | null = null;

function showSaveStatus(text: string, ok: boolean, durationMs: number) {
  saveStatus.value = { text, ok };
  if (saveStatusTimer) clearTimeout(saveStatusTimer);
  saveStatusTimer = setTimeout(() => {
    saveStatus.value = null;
    saveStatusTimer = null;
  }, durationMs);
}

/** 更新全局配置字段。 */
function updateGlobal(patch: Partial<typeof global.value>) {
  store.updateGlobal(patch);
}
</script>

<template>
  <div class="imagebed-panel">
    <!-- 全局设置 -->
    <section class="imagebed-section">
      <h3 class="imagebed-section-title">图床总开关</h3>
      <div class="imagebed-row">
        <label class="imagebed-label">启用图床</label>
        <SettingsSwitch
          label="启用图床"
          :model-value="global.enabled"
          @update:model-value="(v) => updateGlobal({ enabled: v })"
        />
        <span class="imagebed-hint">关闭时图片走本地 .images/ 链路</span>
      </div>

      <div class="imagebed-row">
        <label class="imagebed-label">对象键前缀</label>
        <input
          :value="global.keyPrefix"
          @input="(e) => updateGlobal({ keyPrefix: inputValue(e) })"
          class="imagebed-input"
          placeholder="md-writer"
        />
        <span class="imagebed-hint">桶内区分应用/用途，留空用默认值</span>
      </div>

      <div class="imagebed-row">
        <label class="imagebed-label">单文件上限 (MB)</label>
        <input
          :value="global.maxSizeMb"
          @input="(e) => updateGlobal({ maxSizeMb: Number(inputValue(e)) })"
          class="imagebed-input imagebed-input-sm"
          type="number"
          min="1"
          max="100"
        />
      </div>

      <div class="imagebed-row">
        <label class="imagebed-label">最大边长 (px)</label>
        <input
          :value="global.maxDimension"
          @input="(e) => updateGlobal({ maxDimension: Number(inputValue(e)) })"
          class="imagebed-input imagebed-input-sm"
          type="number"
          min="0"
          max="8192"
        />
        <span class="imagebed-hint">0 = 不缩放</span>
      </div>

      <div class="imagebed-row">
        <label class="imagebed-label">启用压缩</label>
        <SettingsSwitch
          label="启用压缩"
          :model-value="global.compressEnabled"
          @update:model-value="(v) => updateGlobal({ compressEnabled: v })"
        />
      </div>

      <div class="imagebed-row">
        <label class="imagebed-label">压缩质量</label>
        <input
          :value="global.quality"
          @input="(e) => updateGlobal({ quality: Number(inputValue(e)) })"
          class="imagebed-input imagebed-input-sm"
          type="number"
          min="0.1"
          max="1.0"
          step="0.05"
        />
      </div>

      <div class="imagebed-row">
        <label class="imagebed-label">转 WebP</label>
        <SettingsSwitch
          label="转 WebP"
          :model-value="global.convertToWebP"
          @update:model-value="(v) => updateGlobal({ convertToWebP: v })"
        />
        <span class="imagebed-hint">仅 PNG/JPEG 压缩时生效</span>
      </div>
    </section>

    <!-- Provider 列表 -->
    <section class="imagebed-section">
      <div class="imagebed-section-header">
        <h3 class="imagebed-section-title">图床 Provider</h3>
        <button class="imagebed-btn" @click="showAddForm = !showAddForm">+ 添加</button>
      </div>

      <!-- 添加表单 -->
      <div v-if="showAddForm" class="imagebed-add-form">
        <select v-model="addFormPresetId" class="imagebed-select">
          <option value="">选择预设...</option>
          <optgroup v-if="s3Presets.length" label="S3 兼容存储">
            <option v-for="p in s3Presets" :key="p.presetId" :value="p.presetId">
              {{ p.displayName }}
            </option>
          </optgroup>
          <option value="">自定义 HTTP 图床</option>
        </select>
        <button class="imagebed-btn imagebed-btn-primary" @click="addProvider" :disabled="!addFormPresetId">
          创建
        </button>
      </div>

      <!-- Provider 列表 -->
      <div v-if="store.config.providers.length === 0 && !showAddForm" class="imagebed-empty">
        暂无图床 Provider。点击「+ 添加」创建一个。
      </div>

      <div
        v-for="provider in store.config.providers"
        :key="provider.id"
        class="imagebed-provider-item"
        :class="{ active: selectedProviderId === provider.id }"
        @click="selectProvider(provider.id)"
      >
        <div class="imagebed-provider-info">
          <span class="imagebed-provider-name">{{ provider.name }}</span>
          <span class="imagebed-provider-kind">{{ kindLabel(provider.kind) }}</span>
          <span v-if="store.isDefaultProvider(provider.id)" class="imagebed-badge">默认</span>
          <span v-if="!provider.enabled" class="imagebed-badge imagebed-badge-off">未启用</span>
        </div>
        <div class="imagebed-provider-actions" @click.stop>
          <button
            class="imagebed-btn imagebed-btn-sm"
            @click="store.updateProvider(provider.id, { enabled: !provider.enabled })"
          >
            {{ provider.enabled ? '禁用' : '启用' }}
          </button>
          <button
            v-if="!store.isDefaultProvider(provider.id)"
            class="imagebed-btn imagebed-btn-sm"
            @click="store.setDefaultProvider(provider.id)"
          >
            设为默认
          </button>
          <button class="imagebed-btn imagebed-btn-sm imagebed-btn-danger" @click="handleDeleteProvider(provider.id)">
            删除
          </button>
        </div>
      </div>

      <div v-if="selectedProvider && !isEditingProvider" class="imagebed-hint imagebed-saved-row">
        <span>已保存「{{ selectedProvider.name }}」，点击列表项可再次编辑</span>
        <span
          v-if="saveStatus"
          class="imagebed-save-status"
          :class="{ ok: saveStatus.ok, err: !saveStatus.ok }"
          role="status"
        >
          {{ saveStatus.text }}
        </span>
      </div>
    </section>

    <!-- Provider 编辑表单 -->
    <section v-if="selectedProvider && isEditingProvider" class="imagebed-section">
      <div class="imagebed-section-header">
        <h3 class="imagebed-section-title">编辑：{{ selectedProvider.name }}</h3>
        <button class="imagebed-btn imagebed-btn-sm" @click="isEditingProvider = false">收起</button>
      </div>

      <!-- S3 配置 -->
      <template v-if="isS3Provider">
        <div class="imagebed-row">
          <label class="imagebed-label">Scheme</label>
          <select
            :value="selectedProvider.s3.scheme"
            @change="(e) => store.updateProviderS3(selectedProvider!.id, { scheme: inputValue(e) })"
            class="imagebed-select imagebed-select-sm"
          >
            <option value="https">https</option>
            <option value="http">http</option>
          </select>
          <span class="imagebed-hint">MinIO 本地常为 http</span>
        </div>
        <div class="imagebed-row">
          <label class="imagebed-label">Endpoint</label>
          <input
            :value="selectedProvider.s3.endpoint"
            @input="(e) => store.updateProviderS3(selectedProvider!.id, { endpoint: inputValue(e) })"
            class="imagebed-input"
            :placeholder="selectedPreset?.endpoint || 's3.example.com'"
          />
          <span class="imagebed-hint">不含 http(s):// 前缀</span>
        </div>
        <div class="imagebed-row">
          <label class="imagebed-label">Bucket</label>
          <input
            :value="selectedProvider.s3.bucket"
            @input="(e) => store.updateProviderS3(selectedProvider!.id, { bucket: inputValue(e) })"
            class="imagebed-input"
          />
          <span class="imagebed-hint">不存在时上传会自动创建</span>
        </div>
        <div class="imagebed-row">
          <label class="imagebed-label">Region</label>
          <input
            :value="selectedProvider.s3.region"
            @input="(e) => store.updateProviderS3(selectedProvider!.id, { region: inputValue(e) })"
            class="imagebed-input"
            :placeholder="selectedPreset?.region || 'us-east-1'"
          />
          <span class="imagebed-hint">
            留空保存后自动补 {{ selectedPreset?.region || 'us-east-1' }}（SigV4 必填，空值会签名失败）
          </span>
        </div>
        <div class="imagebed-row">
          <label class="imagebed-label">Access Key ID</label>
          <input
            :value="selectedProvider.s3.accessKeyId"
            @input="(e) => store.updateProviderS3(selectedProvider!.id, { accessKeyId: inputValue(e) })"
            class="imagebed-input"
          />
        </div>
        <div class="imagebed-row">
          <label class="imagebed-label">Secret Access Key</label>
          <input
            type="password"
            :value="secretValue(selectedProvider.id)"
            @input="(e) => updateSecret(selectedProvider!.id, inputValue(e))"
            @change="() => persistSecret(selectedProvider!.id)"
            class="imagebed-input"
            placeholder="加密保存到配置文件"
          />
          <span v-if="credentialHint" class="imagebed-hint" :class="credentialHintClass">
            {{ credentialHint }}
          </span>
        </div>
        <div class="imagebed-row">
          <label class="imagebed-label">公网 URL 模板</label>
          <input
            :value="selectedProvider.s3.publicUrlTemplate"
            @input="(e) => store.updateProviderS3(selectedProvider!.id, { publicUrlTemplate: inputValue(e) })"
            class="imagebed-input"
            :placeholder="selectedPreset?.publicUrlTemplate || 'https://{bucket}.{endpoint}/{key}'"
          />
          <span class="imagebed-hint">支持 {bucket} {region} {key} 占位符</span>
        </div>
        <div class="imagebed-row">
          <label class="imagebed-label">Path Style</label>
          <SettingsSwitch
            label="Path Style"
            :model-value="selectedProvider.s3.pathStyle"
            @update:model-value="(v) => store.updateProviderS3(selectedProvider!.id, { pathStyle: v })"
          />
          <span class="imagebed-hint">MinIO/自建单域名必须开启；AWS 等托管服务可关闭</span>
        </div>
      </template>

      <!-- HTTP 配置 -->
      <template v-else>
        <div class="imagebed-row">
          <label class="imagebed-label">上传 URL</label>
          <input
            :value="selectedProvider.http.uploadUrl"
            @input="(e) => store.updateProviderHttp(selectedProvider!.id, { uploadUrl: inputValue(e) })"
            class="imagebed-input"
            placeholder="https://example.com/upload"
          />
        </div>
        <div class="imagebed-row">
          <label class="imagebed-label">Method</label>
          <input
            :value="selectedProvider.http.method"
            @input="(e) => store.updateProviderHttp(selectedProvider!.id, { method: inputValue(e) })"
            class="imagebed-input imagebed-input-sm"
          />
        </div>
        <div class="imagebed-row">
          <label class="imagebed-label">文件字段名</label>
          <input
            :value="selectedProvider.http.fileField"
            @input="(e) => store.updateProviderHttp(selectedProvider!.id, { fileField: inputValue(e) })"
            class="imagebed-input imagebed-input-sm"
          />
        </div>
        <div class="imagebed-row">
          <label class="imagebed-label">Body 格式</label>
          <select
            :value="selectedProvider.http.bodyFormat"
            @change="(e) => store.updateProviderHttp(selectedProvider!.id, { bodyFormat: inputValue(e) })"
            class="imagebed-select"
          >
            <option value="multipart">multipart/form-data</option>
            <option value="raw">raw bytes</option>
          </select>
        </div>
        <div class="imagebed-row">
          <label class="imagebed-label">URL JSON 路径</label>
          <input
            :value="selectedProvider.http.urlJsonPath"
            @input="(e) => store.updateProviderHttp(selectedProvider!.id, { urlJsonPath: inputValue(e) })"
            class="imagebed-input imagebed-input-sm"
            placeholder="data.url"
          />
          <span class="imagebed-hint">空则取响应正文</span>
        </div>
        <div class="imagebed-row">
          <label class="imagebed-label">敏感 Header Keys</label>
          <input
            :value="selectedProvider.http.sensitiveHeaderKeys.join(', ')"
            @input="(e) => store.updateProviderHttp(selectedProvider!.id, { sensitiveHeaderKeys: (inputValue(e) as string).split(',').map((s) => s.trim()).filter(Boolean) })"
            class="imagebed-input"
            placeholder="authorization"
          />
          <span class="imagebed-hint">值加密保存到配置文件</span>
        </div>
      </template>

      <!-- 测试上传 / 保存配置（同一行；保存后随表单一起收起） -->
      <div class="imagebed-row imagebed-action-row">
        <button class="imagebed-btn imagebed-btn-primary" @click="handleTestUpload" :disabled="isTesting">
          {{ isTesting ? '测试中...' : '测试上传' }}
        </button>
        <button class="imagebed-btn imagebed-btn-primary" @click="handleSave" :disabled="store.isSaving">
          {{ store.isSaving ? '保存中...' : '保存配置' }}
        </button>
        <span
          v-if="saveStatus"
          class="imagebed-save-status"
          :class="{ ok: saveStatus.ok, err: !saveStatus.ok }"
          role="status"
        >
          {{ saveStatus.text }}
        </span>
        <div v-if="testResult" class="imagebed-test-result" :class="{ ok: testResult.ok, err: !testResult.ok }">
          {{ testResult.ok ? '✓ 成功：' + testResult.url : '✗ 失败：' + testResult.url }}
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.imagebed-panel {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.imagebed-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.imagebed-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.imagebed-section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--text-color);
}

.imagebed-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.imagebed-label {
  width: 120px;
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-color);
}

.imagebed-hint {
  font-size: 12px;
  color: var(--muted-color);
}

.imagebed-hint.warn {
  color: #d97706;
}

.imagebed-input {
  flex: 1;
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-color);
  color: var(--text-color);
  font-size: 13px;
}

.imagebed-input-sm {
  max-width: 120px;
}

.imagebed-select {
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-color);
  color: var(--text-color);
  font-size: 13px;
}

.imagebed-select-sm {
  max-width: 100px;
}

.imagebed-btn {
  padding: 8px 16px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-color);
  color: var(--text-color);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s;
}

.imagebed-btn:hover {
  background: var(--hover-bg);
}

.imagebed-btn-sm {
  padding: 4px 10px;
  font-size: 12px;
}

.imagebed-btn-primary {
  background: var(--primary-color);
  color: white;
  border-color: var(--primary-color);
}

.imagebed-btn-primary:hover {
  opacity: 0.9;
}

.imagebed-btn-danger {
  color: #ef4444;
  border-color: #ef4444;
}

.imagebed-add-form {
  display: flex;
  gap: 8px;
  align-items: center;
}

.imagebed-empty {
  padding: 16px;
  text-align: center;
  color: var(--muted-color);
  font-size: 13px;
  border: 1px dashed var(--border-color);
  border-radius: 8px;
}

.imagebed-provider-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.15s;
}

.imagebed-provider-item:hover {
  background: var(--hover-bg);
}

.imagebed-provider-item.active {
  border-color: var(--primary-color);
  background: rgba(99, 102, 241, 0.05);
}

.imagebed-provider-info {
  display: flex;
  align-items: center;
  gap: 8px;
}

.imagebed-provider-name {
  font-weight: 600;
  font-size: 13px;
}

.imagebed-provider-kind {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--bg-secondary);
  color: var(--muted-color);
  text-transform: uppercase;
}

.imagebed-badge {
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--primary-color);
  color: white;
}

.imagebed-badge-off {
  background: var(--muted-color);
}

.imagebed-provider-actions {
  display: flex;
  gap: 6px;
}

.imagebed-test-result {
  font-size: 12px;
  padding: 6px 10px;
  border-radius: 6px;
}

.imagebed-test-result.ok {
  background: rgba(34, 197, 94, 0.1);
  color: #22c55e;
}

.imagebed-test-result.err {
  background: rgba(239, 68, 68, 0.1);
  color: #ef4444;
}

.imagebed-action-row {
  flex-wrap: wrap;
}

.imagebed-saved-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.imagebed-save-status {
  font-size: 12px;
  padding: 4px 10px;
  border-radius: 6px;
}

.imagebed-save-status.ok {
  background: rgba(34, 197, 94, 0.1);
  color: #22c55e;
}

.imagebed-save-status.err {
  background: rgba(239, 68, 68, 0.1);
  color: #ef4444;
}
</style>
