import React from 'react';
import { Lang, translations } from '../i18n';

interface RulesModalProps {
  lang: Lang;
  onClose: () => void;
}

export const RulesModal: React.FC<RulesModalProps> = ({ lang, onClose }) => {
  const t = translations[lang].rules;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <h2>{t.title}</h2>
        <ul style={{ paddingLeft: 20, lineHeight: 1.7, color: '#e2e8f0' }}>
          {t.items.map((item, idx) => (
            <li key={idx} style={{ marginBottom: 10 }}>
              {item}
            </li>
          ))}
        </ul>
        <div style={{ textAlign: 'right', marginTop: 18 }}>
          <button className="btn btn-primary" onClick={onClose}>
            {t.close}
          </button>
        </div>
      </div>
    </div>
  );
};
