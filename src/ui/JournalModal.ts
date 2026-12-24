import type { JournalSystem } from '../systems/JournalSystem';
import type { StorySequenceSystem } from '../systems/StorySequenceSystem';
import { createFullscreenButton } from './fullscreenControl';

type JournalTab = 'objectives' | 'entries' | 'codex';

export class JournalModal {
  private readonly backdrop: HTMLDivElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly tabButtons = new Map<JournalTab, HTMLButtonElement>();
  private readonly journal: JournalSystem;
  private readonly story: StorySequenceSystem;
  private readonly onClose: () => void;

  private activeTab: JournalTab = 'objectives';
  private openState = false;

  constructor(
    container: HTMLElement,
    journal: JournalSystem,
    story: StorySequenceSystem,
    onClose: () => void
  ) {
    this.journal = journal;
    this.story = story;
    this.onClose = onClose;

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'modal-backdrop hidden';
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.onClose();
    });

    const modal = document.createElement('div');
    modal.className = 'rpg-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Журнал экспедиции');

    // Header
    const header = document.createElement('div');
    header.className = 'modal-header';
    header.innerHTML = `
      <div>
        <div class="modal-title">ЖУРНАЛ ЭКСПЕДИЦИИ</div>
        <div class="modal-subtitle">Судно «Меридиан» · Записи о Переписывании и берегах Эйдора</div>
      </div>
    `;
    const headerActions = document.createElement('div');
    headerActions.className = 'modal-header-actions';
    const closeBtn = document.createElement('button');
    closeBtn.className = 'modal-close-btn';
    closeBtn.type = 'button';
    closeBtn.title = 'Закрыть (Esc)';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => this.onClose());
    headerActions.append(createFullscreenButton('modal'), closeBtn);
    header.appendChild(headerActions);

    // Tabs
    const tabsBar = document.createElement('div');
    tabsBar.className = 'modal-tabs';
    const tabDefs: Array<{ id: JournalTab; label: string }> = [
      { id: 'objectives', label: 'Задачи экспедиции' },
      { id: 'entries', label: 'Свидетельства и находки' },
      { id: 'codex', label: 'Архив Эйдора' },
    ];
    for (const def of tabDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'modal-tab';
      btn.textContent = def.label;
      btn.addEventListener('click', () => {
        this.activeTab = def.id;
        this.render();
      });
      this.tabButtons.set(def.id, btn);
      tabsBar.appendChild(btn);
    }

    // Body
    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'modal-body';

    // Footer
    const footer = document.createElement('div');
    footer.className = 'modal-footer';
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'rpg-btn rpg-btn-primary';
    backBtn.textContent = 'Вернуться на палубу';
    backBtn.addEventListener('click', () => this.onClose());
    footer.appendChild(backBtn);

    modal.append(header, tabsBar, this.bodyEl, footer);
    this.backdrop.appendChild(modal);
    container.appendChild(this.backdrop);
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(tab?: JournalTab): void {
    if (tab) this.activeTab = tab;
    this.openState = true;
    this.journal.markAllRead();
    this.backdrop.classList.remove('hidden');
    this.render();
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.backdrop.classList.add('hidden');
  }

  public render(): void {
    for (const [id, btn] of this.tabButtons) {
      btn.classList.toggle('active', id === this.activeTab);
    }

    this.bodyEl.innerHTML = '';

    if (this.activeTab === 'objectives') {
      this.renderObjectives();
    } else if (this.activeTab === 'entries') {
      this.renderEntries();
    } else {
      this.renderCodex();
    }
  }

  private renderObjectives(): void {
    const quests = this.story.getAllQuests().filter((q) => q.status !== 'locked');
    const completedQuests = quests.filter((q) => q.status === 'completed').length;
    const progress = document.createElement('div');
    progress.className = 'journal-progress';
    progress.innerHTML = `
      <span>Сюжетная последовательность · Акт I «Меридиан»</span>
      <strong>Выполнено заданий: ${completedQuests} / ${quests.length}</strong>
    `;
    this.bodyEl.appendChild(progress);

    const list = document.createElement('div');
    list.className = 'objective-list';

    for (const q of quests) {
      const done = q.status === 'completed';
      const card = document.createElement('div');
      card.className = `objective-card${done ? ' completed' : ''}`;
      const badge =
        q.definition.category === 'mystery'
          ? ' <span class="quest-tag quest-tag-mystery">Тайна Атласа</span>'
          : q.definition.category === 'expedition'
          ? ' <span class="quest-tag">Экспедиция</span>'
          : '';
      const stepsHtml = q.definition.steps
        .map((st) => {
          const stepDone = done || q.completedStepIds.includes(st.id);
          return `<div class="quest-step-row${stepDone ? ' done' : ''}"><span>${stepDone ? '✓' : '○'}</span><span>${st.label}</span></div>`;
        })
        .join('');
      card.innerHTML = `
        <span class="objective-check">${done ? '✓' : '◆'}</span>
        <div class="quest-card-body">
          <div class="objective-card-title">${q.definition.title}${badge}</div>
          <div class="objective-card-desc">${q.definition.summary}</div>
          <div class="quest-step-list">${stepsHtml}</div>
        </div>
      `;
      list.appendChild(card);
    }

    this.bodyEl.appendChild(list);
  }

  private renderEntries(): void {
    const all = this.journal.getEntries();
    const unlocked = this.journal.getUnlockedEntries();

    const progress = document.createElement('div');
    progress.className = 'journal-progress';
    progress.innerHTML = `
      <span>Найденные улики, карты и записи экипажа</span>
      <strong>Открыто записей: ${unlocked.length} / ${all.length}</strong>
    `;
    this.bodyEl.appendChild(progress);

    const list = document.createElement('div');
    list.className = 'entry-list';

    for (const entry of unlocked) {
      const card = document.createElement('article');
      card.className = 'entry-card';

      const paragraphs = entry.details.map((p) => `<p>${p}</p>`).join('');
      const quoteHtml = entry.quote ? `<blockquote class="lore-quote">${entry.quote}</blockquote>` : '';

      card.innerHTML = `
        <div class="entry-meta">
          <span>${entry.category}</span>
          <span>${entry.dateLabel}</span>
        </div>
        <h3 class="entry-title">${entry.title}</h3>
        <div class="entry-body">
          <p><strong>${entry.summary}</strong></p>
          ${paragraphs}
        </div>
        ${quoteHtml}
      `;
      list.appendChild(card);
    }

    this.bodyEl.appendChild(list);
  }

  private renderCodex(): void {
    const groups: Array<'Судно и Атлас' | 'Команда «Меридиана»' | 'Семь цивилизаций Эйдора'> = [
      'Судно и Атлас',
      'Команда «Меридиана»',
      'Семь цивилизаций Эйдора',
    ];
    const items = this.journal.getCodex();

    for (const groupName of groups) {
      const heading = document.createElement('h3');
      heading.className = 'codex-group-title';
      heading.textContent = groupName;
      this.bodyEl.appendChild(heading);

      const list = document.createElement('div');
      list.className = 'codex-list';
      for (const item of items.filter((c) => c.group === groupName)) {
        const card = document.createElement('article');
        card.className = 'codex-card';
        card.innerHTML = `
          <div class="entry-meta"><span>${item.subtitle}</span></div>
          <h4 class="entry-title">${item.title}</h4>
          <div class="entry-body"><p>${item.description}</p></div>
        `;
        list.appendChild(card);
      }
      this.bodyEl.appendChild(list);
    }
  }
}
