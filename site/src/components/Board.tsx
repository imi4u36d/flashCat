import {useI18n} from '../i18n';
import {ENGINES} from '../data';
import {SectionHead, cx} from './ui';

export function Board() {
  const {copy} = useI18n();

  return (
    <section className="section" id="engines">
      <SectionHead code="01" title={copy.board.title} lead={copy.board.lead} />
      <div className="board" data-reveal>
        <div className="board-head">
          <span>{copy.board.head.engine}</span>
          <span>{copy.board.head.port}</span>
          <span>{copy.board.head.mode}</span>
          <span>{copy.board.head.id}</span>
          <span>{copy.board.head.status}</span>
        </div>
        {ENGINES.map((engine, index) => (
          <div className="board-row" key={engine.id}>
            <span className="board-engine">{engine.name}</span>
            <span className="board-port">:{engine.port}</span>
            <span className="board-mode">{engine.hot ? copy.board.hot : copy.board.restart}</span>
            <span className="board-id">{engine.id}</span>
            <span className="board-status">
              <span className={cx('dot', index === 1 && 'on')} />
              {index === 1 ? copy.board.ready : copy.board.standby}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}