# Validación local de TRENORO AI

No usar credenciales reales, material de clientes ni servicios de producción en estas pruebas.

## Requisitos
- Node.js 22.16 o posterior de la rama 22.
- Python 3.11 o posterior.
- FFmpeg y FFprobe disponibles en PATH.

Desde trenoro-academy:
```sh
python check_all.py
node backend/smoke.mjs
```

El smoke test inicia servicios simulados en loopback con credenciales efímeras y un registro y SQLite temporales. Comprueba nueve combinaciones de preguntas y membresías y elimina su entorno al finalizar. No verifica embeddings reales, Whisper ni compras Apple.

## Validación real posterior (bloqueante antes del lanzamiento)
1. Crear una instancia aislada de AnythingLLM con almacenamiento persistente y embeddings locales compatibles con español. No publicar su interfaz ni API.
2. Configurar un único registro privado compartido entre el publicador y tutor, y un volumen SQLite persistente. No copiar registros de producción al laboratorio.
3. Configurar la verificación de identidad y membresía de staging con cuentas reales de prueba; no exponer un selector de niveles en la API.
4. Mantener AI_GENERATION_MODE=extractive y MONTHLY_BUDGET_MICROUSD=0.
5. Procesar un video ficticio con Whisper local, revisar, publicar, consultar en los tres niveles, retirar, verificar denegación y restaurar únicamente a borradores.
6. Confirmar que el tutor no retorna contenido retirado ni de una membresía superior. Medir relevancia real y consumo del servidor. Probar cambios de membresía y fallos.
7. Registrar evidencia de cada resultado y no habilitar producción ante fallos.

Las copias ZIP y JSON no están cifradas. Guardarlas en almacenamiento privado cifrado, nunca en GitHub. Realizar las copias sin editar los borradores simultáneamente. El procedimiento de recuperación no incluye los videos originales, los vectores ni la base SQLite de consumo; conservarlos por separado. La recuperación del registro genera candidatos no aprobados; nunca sustituir directamente el registro activo.

## Criterio de salida
Suite completa verde y smoke test verde son necesarios pero insuficientes: también se exige integración real con AnythingLLM, Whisper, identidad, compras y cliente iOS. No desplegar automáticamente a producción.
