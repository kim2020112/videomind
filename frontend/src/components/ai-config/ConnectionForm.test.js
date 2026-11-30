import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import ConnectionForm from './ConnectionForm.vue'

const pending = reactive({ save: false, discover: false })

function model(id, overrides = {}) {
  return {
    id,
    name: id,
    model: `upstream-${id}`,
    source: 'discovered',
    discovery_status: 'not_returned',
    test_status: 'untested',
    test_message: '',
    tested_at: '',
    ...overrides,
  }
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
    primary_model_id: 'manual',
    models: [
      model('manual', { source: 'manual', discovery_status: 'manual' }),
      model('known', { test_status: 'failed', test_message: 'blocked', tested_at: '2026-07-17T00:00:00Z' }),
    ],
  }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('ConnectionForm', () => {
  it('shows the saved masked key without reading its plaintext or submitting the mask', async () => {
    const revealApiKey = vi.fn()
    const wrapper = mount(ConnectionForm, {
      props: { connection: connection(), pending, revealApiKey },
    })

    expect(wrapper.get('input[name="api_key"]').element.value).toBe('sk-t******cret')
    expect(wrapper.get('input[name="api_key"]').attributes('type')).toBe('text')
    expect(wrapper.get('button[aria-label="显示 API Key"]').attributes('aria-pressed')).toBe('false')
    expect(revealApiKey).not.toHaveBeenCalled()

    await wrapper.get('.discover-row button').trigger('click')
    await wrapper.get('form').trigger('submit')

    expect(wrapper.emitted('discover')[0][0].api_key).toBe('')
    expect(wrapper.emitted('save')[0][0].api_key).toBe('')
    expect(wrapper.emitted('dirtyChange').every(([dirty]) => !dirty)).toBe(true)
    wrapper.unmount()
  })

  it('reveals only on demand and restores the mask without making the form dirty', async () => {
    const revealApiKey = vi.fn().mockResolvedValue('sk-test-original-secret')
    const wrapper = mount(ConnectionForm, {
      props: { connection: connection(), pending, revealApiKey },
    })

    await wrapper.get('button[aria-label="显示 API Key"]').trigger('click')
    await flushPromises()

    expect(revealApiKey).toHaveBeenCalledExactlyOnceWith('c1')
    expect(wrapper.get('input[name="api_key"]').element.value).toBe('sk-test-original-secret')
    expect(wrapper.get('button[aria-label="隐藏 API Key"]').attributes('aria-pressed')).toBe('true')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')[0][0].api_key).toBe('')

    await wrapper.get('button[aria-label="隐藏 API Key"]').trigger('click')
    expect(wrapper.get('input[name="api_key"]').element.value).toBe('sk-t******cret')
    expect(wrapper.emitted('dirtyChange').every(([dirty]) => !dirty)).toBe(true)
    wrapper.unmount()
  })

  it('disables repeated reveal requests while loading and supports retry after failure', async () => {
    let rejectReveal
    const revealApiKey = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve, reject) => { rejectReveal = reject }))
      .mockResolvedValueOnce('sk-test-original-secret')
    const wrapper = mount(ConnectionForm, {
      props: { connection: connection(), pending, revealApiKey },
    })

    await wrapper.get('button[aria-label="显示 API Key"]').trigger('click')
    const button = wrapper.get('button[aria-label="显示 API Key"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('aria-busy')).toBe('true')
    await button.trigger('click')
    expect(revealApiKey).toHaveBeenCalledTimes(1)

    rejectReveal(new Error('需要管理员权限'))
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('需要管理员权限')
    expect(wrapper.get('input[name="api_key"]').element.value).toBe('sk-t******cret')
    expect(button.attributes('disabled')).toBeUndefined()

    await button.trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('input[name="api_key"]').element.value).toBe('sk-test-original-secret')
    wrapper.unmount()
  })

  it('selects the saved mask for replacement and saves only the entered key', async () => {
    const revealApiKey = vi.fn()
    const wrapper = mount(ConnectionForm, {
      attachTo: document.body,
      props: { connection: connection(), pending, revealApiKey },
    })
    const input = wrapper.get('input[name="api_key"]')

    input.element.focus()
    await nextTick()
    expect(input.element.selectionStart).toBe(0)
    expect(input.element.selectionEnd).toBe('sk-t******cret'.length)
    await input.setValue('sk-replacement-secret')
    expect(input.attributes('type')).toBe('password')
    input.element.blur()
    await nextTick()
    expect(input.element.value).toBe('sk-r******cret')

    await wrapper.get('button[aria-label="显示 API Key"]').trigger('click')
    expect(input.element.value).toBe('sk-replacement-secret')
    expect(revealApiKey).not.toHaveBeenCalled()
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')[0][0].api_key).toBe('sk-replacement-secret')
    expect(wrapper.emitted('dirtyChange').at(-1)).toEqual([true])
    wrapper.unmount()
  })

  it('treats a pasted saved mask as unchanged instead of overwriting the key', async () => {
    const wrapper = mount(ConnectionForm, {
      props: { connection: connection(), pending },
    })
    const input = wrapper.get('input[name="api_key"]')

    await input.setValue('sk-replacement-secret')
    await input.setValue(connection().api_key)
    await wrapper.get('.discover-row button').trigger('click')
    await wrapper.get('form').trigger('submit')

    expect(wrapper.emitted('discover')[0][0].api_key).toBe('')
    expect(wrapper.emitted('save')[0][0].api_key).toBe('')
    expect(wrapper.emitted('dirtyChange').at(-1)).toEqual([false])
    expect(input.element.value).toBe(connection().api_key)
    expect(wrapper.get('button[aria-label="显示 API Key"]').attributes('aria-pressed')).toBe('false')
    wrapper.unmount()
  })

  it('does not reveal an old connection after switching to a different connection', async () => {
    let resolveReveal
    const revealApiKey = vi.fn(() => new Promise(resolve => { resolveReveal = resolve }))
    const wrapper = mount(ConnectionForm, {
      props: { connection: connection(), pending, revealApiKey },
    })

    await wrapper.get('button[aria-label="显示 API Key"]').trigger('click')
    await wrapper.setProps({ connection: { ...connection(), id: 'c2', api_key: 'sk-n******next' } })
    resolveReveal('sk-test-original-secret')
    await flushPromises()

    expect(wrapper.get('input[name="api_key"]').element.value).toBe('sk-n******next')
    expect(wrapper.find('button[aria-label="隐藏 API Key"]').exists()).toBe(false)
    expect(wrapper.emitted('dirtyChange').at(-1)).toEqual([false])
    wrapper.unmount()
  })

  it('keeps a replacement key when an earlier reveal request finishes', async () => {
    let resolveReveal
    const revealApiKey = vi.fn(() => new Promise(resolve => { resolveReveal = resolve }))
    const wrapper = mount(ConnectionForm, {
      props: { connection: connection(), pending, revealApiKey },
    })

    await wrapper.get('button[aria-label="显示 API Key"]').trigger('click')
    await wrapper.get('input[name="api_key"]').setValue('sk-replacement-secret')
    resolveReveal('sk-test-original-secret')
    await flushPromises()

    expect(wrapper.find('button[aria-label="隐藏 API Key"]').exists()).toBe(false)
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')[0][0].api_key).toBe('sk-replacement-secret')
    expect(wrapper.get('input[name="api_key"]').element.value).not.toBe('sk-test-original-secret')
    wrapper.unmount()
  })

  it('can show a newly entered key without making a server request', async () => {
    const revealApiKey = vi.fn()
    const wrapper = mount(ConnectionForm, {
      props: { connection: null, pending, revealApiKey },
    })
    const input = wrapper.get('input[name="api_key"]')

    await input.setValue('sk-brand-new-secret')
    await wrapper.get('button[aria-label="显示 API Key"]').trigger('click')
    expect(input.element.value).toBe('sk-brand-new-secret')
    expect(input.attributes('type')).toBe('text')
    expect(revealApiKey).not.toHaveBeenCalled()
    await wrapper.get('button[aria-label="隐藏 API Key"]').trigger('click')
    expect(input.element.value).not.toBe('sk-brand-new-secret')
    wrapper.unmount()
  })

  it('merges discovery into the full catalog without replacing the primary or test results', async () => {
    const wrapper = mount(ConnectionForm, {
      props: { connection: connection(), pending },
    })

    await wrapper.setProps({
      discoveryResult: {
        base_url: 'https://gateway.example.com/v1',
        models_url: '',
        discovery_url: 'https://gateway.example.com/v1/models',
        models: [
          { name: 'Known now', model: 'upstream-known' },
          { name: 'New', model: 'upstream-new' },
        ],
      },
    })
    await nextTick()

    const select = wrapper.get('select[name="primary_model"]')
    expect(select.element.value).toBe('manual')
    expect(wrapper.findAll('option').map(option => option.text())).toEqual(expect.arrayContaining([
      expect.stringContaining('upstream-manual'),
      expect.stringContaining('upstream-known'),
      expect.stringContaining('upstream-new'),
    ]))

    await wrapper.get('form').trigger('submit')
    const payload = wrapper.emitted('save')[0][0]
    const known = payload.models.find(item => item.id === 'known')
    expect(payload.primary_model).toBe('manual')
    expect(known.discovery_status).toBe('available')
    expect(known.test_status).toBe('failed')
    expect(known.test_message).toBe('blocked')
  })

  it('automatically selects a manually added model', async () => {
    const wrapper = mount(ConnectionForm, { props: { connection: connection(), pending } })
    const input = wrapper.get('input[name="manual_model"]')

    await input.setValue('custom-model')
    await input.trigger('keydown', { key: 'Enter' })
    await wrapper.get('form').trigger('submit')

    const payload = wrapper.emitted('save')[0][0]
    const added = payload.models.find(item => item.model === 'custom-model')
    expect(added).toMatchObject({ source: 'manual', discovery_status: 'manual', test_status: 'untested' })
    expect(payload.primary_model).toBe(added.id)
  })

  it('renders identical model names and ids only once', () => {
    const configured = connection()
    configured.models.push(model('deepseek', {
      name: 'deepseek-v4-flash',
      model: 'deepseek-v4-flash',
    }))
    const wrapper = mount(ConnectionForm, {
      props: { connection: configured, pending },
    })

    expect(wrapper.get('option[value="deepseek"]').text()).toBe('deepseek-v4-flash')
  })

  it('focuses the first invalid field and reports dirty changes', async () => {
    const wrapper = mount(ConnectionForm, {
      attachTo: document.body,
      props: { connection: null, pending },
    })

    await wrapper.get('form').trigger('submit')
    await nextTick()
    expect(document.activeElement).toBe(wrapper.get('input[name="connection_name"]').element)

    await wrapper.get('input[name="connection_name"]').setValue('New gateway')
    expect(wrapper.emitted('dirtyChange').at(-1)).toEqual([true])
    wrapper.unmount()
  })
})
