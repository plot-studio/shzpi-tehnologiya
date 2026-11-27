import React, { useEffect, useRef, useState } from 'react';
import { Box, DraftingCompass } from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';
import { formatNominal, formatValue, SourceReference } from './workbench-data';

const drawingSize = 220;

function drawSteelBall(ctx, scale) {
  const radius = Math.round(77 * scale);
  const size = radius * 2 + 2;
  const { width, height } = ctx.canvas;
  const ball = ctx.createImageData(size, size);

  // Light the visible half of an orthographic sphere using its surface normals.
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const x = (column + 0.5 - size / 2) / radius;
      const y = (row + 0.5 - size / 2) / radius;
      const distance = x * x + y * y;
      const edge = Math.min(1, Math.max(0, (1 - distance) * radius / 2 + 0.5));
      if (edge === 0) continue;
      const z = Math.sqrt(Math.max(0, 1 - distance));
      const key = Math.max(0, -0.48 * x - 0.61 * y + 0.63 * z);
      const reflection = Math.max(0, -0.25 * x - 0.34 * y + 0.906 * z);
      const fill = Math.max(0, 0.72 * x + 0.56 * y + 0.4 * z);
      const rim = (1 - z) ** 3 * Math.max(0, x + 0.48 * y);
      const tone = 34 + 105 * key + 18 * fill + 19 * rim + 25 * reflection ** 5 + 84 * reflection ** 22;
      const pixel = (row * size + column) * 4;
      ball.data[pixel] = tone * 0.94 + 3;
      ball.data[pixel + 1] = tone * 0.97 + 4;
      ball.data[pixel + 2] = tone + 8;
      ball.data[pixel + 3] = edge * 255;
    }
  }

  ctx.putImageData(ball, Math.round((width - size) / 2), Math.round((height - size) / 2));
}

function drawBallScheme(ctx, measurement) {
  const center = { x: 110, y: 92 };
  const radius = 61;
  const contour = '#245b9b';
  const guides = '#64758c';
  const annotation = '#18364f';
  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, 2 * Math.PI);
  ctx.fillStyle = '#245b9b08';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = contour;
  ctx.stroke();

  function line(x1, y1, x2, y2) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  ctx.strokeStyle = guides;
  ctx.lineWidth = 1;
  ctx.setLineDash([9, 4, 2, 4]);
  line(24, 92, 196, 92);
  line(110, 12, 110, 173);
  ctx.setLineDash([]);
  line(49, 105, 49, 187);
  line(171, 105, 171, 187);
  ctx.strokeStyle = annotation;
  line(49, 181, 171, 181);
  line(49, 181, 59, 177);
  line(49, 181, 59, 185);
  line(171, 181, 161, 177);
  line(171, 181, 161, 185);
  ctx.fillStyle = annotation;
  ctx.font = '17px Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(measurement, center.x, 205);
}

export function EngineeringView({ variant, operation, route, loading }) {
  const canvas = useRef(null);
  const [mode, setMode] = useState('model');
  const reduceMotion = useReducedMotion();
  const diameter = formatNominal(variant.diameterUm);
  const scheme = mode === 'scheme';
  const schemeMeasurement = scheme ? diameter : '';

  useEffect(() => {
    const surface = canvas.current;
    const ctx = surface.getContext('2d');
    if (!ctx) return;
    const scale = Math.min(3, Math.max(2, window.devicePixelRatio ?? 1));
    surface.width = Math.round(drawingSize * scale);
    surface.height = Math.round(drawingSize * scale);
    if (scheme) {
      ctx.scale(scale, scale);
      drawBallScheme(ctx, schemeMeasurement);
    } else {
      drawSteelBall(ctx, scale);
    }
  }, [scheme, schemeMeasurement]);

  return (
    <section className="panel engineering-view" aria-labelledby="engineering-title">
      <header className="pane-header">
        <h2 id="engineering-title">Карточка изделия</h2>
        <div className="drawing-modes" role="group" aria-label="Режим отображения шарика">
          <button type="button" aria-pressed={!scheme} onClick={() => setMode('model')}><Box size={14} aria-hidden="true" />Объёмный вид</button>
          <button type="button" aria-pressed={scheme} onClick={() => setMode('scheme')}><DraftingCompass size={14} aria-hidden="true" />Схема</button>
        </div>
      </header>
      <div className="engineering-view-body">
        <figure className="drawing-board">
          <canvas ref={canvas} width={drawingSize} height={drawingSize} role="img"
            aria-label={`${scheme ? 'Размерная схема' : 'Объёмный вид'} шарика ${diameter}`} />
          <figcaption>Без масштаба</figcaption>
        </figure>
        <div className="product-card-details">
          <div>
            <h3>Шарик {diameter} <span className="product-grade" title="Степень точности">{variant.grade}</span></h3>
            <p className="product-standard">Стальной подшипниковый шарик · ГОСТ 3722-2014</p>
          </div>
          {(operation || loading) && (
            <motion.dl className="engineering-readout" key={`${variant.id}:${operation?.id ?? ''}`}
              initial={reduceMotion ? false : { opacity: 0.72 }} animate={{ opacity: 1 }}
              transition={{ duration: reduceMotion ? 0 : 0.16, ease: [0.16, 1, 0.3, 1] }}>
              <div><dt>Выбранный этап</dt><dd>{operation?.stage ?? 'Загружается…'}</dd></div>
              <div>
                <dt>Диаметр после этапа</dt><dd>{!operation ? '—' : formatValue(operation.working?.[operation.sourceCell]?.value ?? operation.diameterMm, 'Нет данных')}{operation && (operation.working?.[operation.sourceCell] || operation.diameterMm != null) ? ' мм' : ''}</dd>
                {operation?.sourceCell && <dd className="product-source source-ref"><SourceReference cell={operation.sourceCell} /></dd>}
              </div>
            </motion.dl>
          )}
          {route && (
            <p className="product-route">
              <span>Документация</span>
              {route.route.length ? 'Заводской комплект на сверке' : 'Расчётная книга Excel'}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
