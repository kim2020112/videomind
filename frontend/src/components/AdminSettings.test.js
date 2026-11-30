import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import AdminSettings from './AdminSettings.vue'
import ConnectionForm from './ai-config/ConnectionForm.vue'

function response(data, ok = true) {
  return { ok, json: vi.fn().mockResolvedValue(data) }
}

function connection() {
  return {
    id: 'c1',
    name: 'Gateway',
    api_format: 'openai',
    api_key: 'sk-t******cret',
    base_url: 'https://gateway.example.com/v1',
    models_url: '',
    discovery_url: '',
    primary_model_id: 'm1',
    models: [{
      id: 'm1',
      name: 'Model',
      model: 'model-1',
      source: 'discovered',
      discovery_status: 'available',
      test_status: 'untested',
      test_message: '',
      tested_at: '',
    }],
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  document.body.style.overflow = ''
})

async function openSettings(fetchResponse) {
  global.fetch = vi.fn().mockResolvedValue(fetchResponse)
  const wrapper = mount(AdminSettings, {
    attachTo: document.body,
    props: { visible: false },
  })
  await wrapper.setProps({ visible: true })
  await flushPromises()
  return wrapper
}

describe('AdminSettings', () => {
  it('connects on-demand key reveal to the editor and preserves the saved key on submit', async () => {
    const configured = connection()
    const wrapper = await openSettings(response({
      connections: [configured],
      active: { connection_id: 'c1', model_id: 'm1' },
      platforms: {},
    }))
    const editButton = document.querySelector('button[aria-label="编辑连接"]')
    expect(editButton).not.toBeNull()
    editButton.click()
    await nextTick()
    const form = wrapper.getComponent(ConnectionForm)
    expect(form.get('input[name="api_key"]').element.value).toBe('sk-t******cret')
    expect(global.fetch.mock.calls.some(([url]) => url.endsWith('/api-key'))).toBe(false)

    global.fetch.mockResolvedValueOnce(response({ api_key: 'sk-test-original-secret' }))
    await form.get('button[aria-label="显示 API Key"]').trigger('click')
    await flushPromises()
    expect(global.fetch).toHaveBeenLastCalledWith('/api/admin/ai-config/connections/c1/api-key', expect.objectContaining({ cache: 'no-store' }))
    expect(form.get('input[name="api_key"]').element.value).toBe('sk-test-original-secret')

    global.fetch.mockResolvedValueOnce(response({
      connection: configured,
      active: { connection_id: 'c1', model_id: 'm1' },
    }))
    await form.get('form').trigger('submit')
    await flushPromises()
    const [url, options] = global.fetch.mock.calls.at(-1)
    expect(url).toBe('/api/admin/ai-config/connections/c1')
    expect(options.method).toBe('PUT')
    expect(JSON.parse(options.body).api_key).toBe('')
    expect(wrapper.findComponent(ConnectionForm).exists()).toBe(false)
    wrapper.unmount()
  })

  it('closes after viewing a key without prompting to discard unsaved changes', async () => {
    const wrapper = await openSettings(response({
      connections: [connection()],
      active: { connection_id: 'c1', model_id: 'm1' },
      platforms: {},
    }))
    const editButton = document.querySelector('button[aria-label="编辑连接"]')
    editButton.click()
    await nextTick()
    global.fetch.mockResolvedValueOnce(response({ api_key: 'sk-test-original-secret' }))
    await wrapper.getComponent(ConnectionForm).get('button[aria-label="显示 API Key"]').trigger('click')
    await flushPromises()
    document.querySelector('[aria-label="关闭通用配置"]').click()
    await nextTick()

    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(document.body.textContent).not.toContain('放弃未保存的修改？')
    wrapper.unmount()
  })

  it('routes Escape through discard confirmation when the form is dirty', async () => {
    const wrapper = await openSettings(response({ connections: [], active: {} }))
    document.querySelector('.add-button').click()
    await nextTick()

    const form = wrapper.getComponent(ConnectionForm)
    await form.get('input[name="connection_name"]').setValue('Unsaved gateway')
    document.querySelector('#ai-settings-title').closest('[role="dialog"]')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()

    expect(document.body.textContent).toContain('放弃未保存的修改？')
    expect(wrapper.emitted('close')).toBeUndefined()

    document.querySelector('.base-dialog-overlay--confirmation .confirm-button--danger').click()
    await nextTick()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('keeps delete confirmation open while pending and shows failure in place', async () => {
    let resolveDelete
    const deleteRequest = new Promise(resolve => { resolveDelete = resolve })
    const configured = connection()
    const wrapper = await openSettings(response({
      connections: [configured],
      active: { connection_id: 'c1', model_id: 'm1' },
    }))
    global.fetch.mockReturnValueOnce(deleteRequest)

    document.querySelector('.icon-button.danger').click()
    await nextTick()
    document.querySelector('.base-dialog-overlay--confirmation .confirm-button--danger').click()
    await nextTick()

    const confirmation = document.querySelector('.base-dialog-overlay--confirmation')
    expect(confirmation.textContent).toContain('删除中...')
    expect(confirmation.querySelector('.base-dialog-close')).toBeNull()

    resolveDelete(response({ detail: '连接仍被任务使用' }, false))
    await flushPromises()

    expect(document.querySelector('.base-dialog-overlay--confirmation')).not.toBeNull()
    expect(document.body.textContent).toContain('连接仍被任务使用')
    expect(document.querySelector('.base-dialog-overlay--confirmation .confirm-button--danger').textContent).toContain('删除')
    wrapper.unmount()
  })
})

it('protects an unsaved platform cookie when closing settings', async () => {
  const wrapper = await openSettings(response({ connections: [], active: {}, platforms: {} }))
  document.querySelector('#bilibili-cookie').value = 'SESSDATA=draft'
  document.querySelector('#bilibili-cookie').dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  document.querySelector('[aria-label="关闭通用配置"]').click()
  await nextTick()
  expect(document.body.textContent).toContain('放弃未保存的修改？')
  expect(wrapper.emitted('close')).toBeUndefined()
  wrapper.unmount()
})
