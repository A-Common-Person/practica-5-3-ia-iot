# Práctica 5.3 · Control por voz de la excavadora IoT

[Aplicación en GitHub Pages](https://a-common-person.github.io/practica-5-3-ia-iot/) · [Swagger del carrito](https://vehiculo-iot-erik.duckdns.org/docs)

Aplicación independiente para la **unidad 1**, con la ESP apagada. Permite grabar una instrucción en español, revisar la transcripción y el código propuesto, y confirmar un pulso virtual con DETENER al finalizar. El modo local permite ensayar sin cuenta. La interpretación de voz real requiere el servicio auxiliar en EC2 y la clave de un proveedor gratuito.

## Demostración con «Alexa»

Selecciona Google Gemini, inicia sesión en CONTROL y elige la activación Alexa. Al habilitar el control se abre el micrófono para una orden. Di «Alexa, avanza» o «Alexa, haz lo opuesto de girar a la derecha» y pulsa Finalizar. La transcripción debe incluir la invocación al inicio. Comprueba Avanzar (1) o Girar la cabina a la izquierda (4) antes de confirmar. El profesor puede usar una cuenta CONTROL de prueba con permiso de operación sobre la unidad 1. Comparte sus datos en privado.

### Conversación por voz

Selecciona **Alexa · conversación por voz**, inicia sesión y habilita el micrófono una vez. Con la página visible, el reconocimiento de voz del navegador espera «Alexa». Puedes decir el nombre solo o seguido de la primera frase. Gemini recibe los turnos posteriores y hasta ocho mensajes recientes de esa sesión. Responde en pantalla y en voz alta cuando el navegador dispone de síntesis. Prueba «Alexa», «¿Qué puedo hacer con la cabina?» y «¿Y hacia el otro lado?». Las preguntas no envían movimientos. Una orden como «gira la cabina a la izquierda» muestra la propuesta para confirmar. Tras el pulso, el modo continúa si la parada se completó correctamente.

**DETENER**, Escape o «detente» terminan la conversación, cancelan cualquier propuesta y envían STOP al destino seleccionado. La parada por voz se resuelve en el cliente al recibir la frase del reconocedor. El botón funciona también si falla el reconocimiento. Ocultar la página cierra la escucha. La compatibilidad y los permisos del reconocimiento dependen del navegador; este puede usar servicios externos para transcribir incluso mientras espera la invocación. La onda muestra la entrada real desde que se concede permiso. Si falla el reconocedor del navegador, el auxiliar de Gemini transcribe fragmentos con voz tras una pausa, incluso mientras espera «Alexa». Esta alternativa consume cuota y la parada por voz depende de la red. El historial existe en la memoria de la sesión.

### Movimiento automático virtual

En Configurar el control selecciona **Alexa · movimiento automático**, inicia sesión y habilita la escucha. Cada orden dirigida a Alexa sustituye la anterior. El estado se registra una sola vez por orden y se mantiene hasta otra orden, una parada o un fallo que desarme el control. El botón DETENER y la voz «detente» tienen prioridad. Las preguntas conservan el movimiento actual. El catálogo resuelve las frases conocidas y Gemini interpreta las demás. La confirmación manual y el pulso temporizado siguen disponibles en los otros modos.

El selector de voz muestra las voces españolas disponibles en el dispositivo. Por defecto se da preferencia a una voz femenina conocida. El botón DETENER permanece visible al desplazarse.

## Primer ensayo

1. Deja **Local · ensayo sin envío** y **Ensayo de texto local**. Pulsa **Habilitar control**, escribe «levanta el brazo» y pulsa **Interpretar**. Debes ver **Subir pala, código 5**. Al confirmar, la consola muestra el 5 seguido por el 9. La decisión local usa el catálogo de frases.
2. Repite con «no subas el brazo» y «avanza y retrocede». Deben rechazarse. **Grabar** en este modo permite escuchar el micrófono en el navegador. El audio se queda en la pestaña.
3. Para usar IA real, configura el auxiliar, inicia sesión en CONTROL y selecciona Gemini o Groq. Puedes conservar el destino local mientras pruebas transcripción y latencia. Habilita el control otra vez después de cada cambio o error.
4. Para registrar en RDS, elige **AWS · registro virtual**, espera **WSS conectado** y selecciona un proveedor. La ESP debe estar desconectada. Graba, finaliza, compara la frase y confirma antes de 15 segundos. El modo AWS exige una sesión, el catálogo activo y WSS disponible.
5. **DETENER** y **Escape** cancelan cualquier propuesta y envían el código 9 directamente si hay acceso REST. La captura y las peticiones de IA se invalidan al ocultar la página. Una consulta abortada puede haber llegado al servidor. Los temporizadores del navegador sirven para este laboratorio virtual.

## Arquitectura

```text
frontend/
  index.html · css/styles.css · vendor/bootstrap-grid.min.css · favicon.svg
  catalogo.json                  frases admitidas y nombres de la práctica
  js/audio-manager.js            permisos, MediaRecorder, onda y liberación de pistas
  js/ai-client.js                envío multipart autenticado, timeout y errores
  js/command-controller.js       confirmación, vigencia, pulso, parada y cancelación
  js/api-client.js               sesión, catálogo y registro virtual existentes
  js/ws-client.js                suscripción y reconexión limitada
  js/config.js · js/ui.js · js/app.js    conexiones, presentación y montaje
backend/
  main.py                        POST /voice/interpret, identidad, límite y audio
  providers.py                   adaptadores Gemini y Groq
  schemas.py                     propuesta estricta y validación independiente
  requirements.txt · .env.example
tests/                           pruebas de control, audio y contrato
```

El auxiliar devuelve una propuesta. El navegador valida la propuesta contra el catálogo y envía la orden cuando el operador la confirma. La transcripción, la aceptación HTTP y el evento WSS se muestran por separado. Cada registro tiene un UUID distinto, incluido DETENER. RDS muestra el diagnóstico de `GET /health`. El monitor de la unidad acredita el evento virtual.

## Contratos de la unidad 1

Origen HTTPS `https://vehiculo-iot-erik.duckdns.org`. Los contratos se tomaron de la versión de FastAPI y del cliente usados para 5.2. Es necesario verificarlos con la instancia encendida y una sesión de la unidad.

| Operación | Entrada | Acuse y uso |
|---|---|---|
| GET /health | Pública | 200, campos api y database |
| POST /auth/login | JSON con correo y password | 200, access_token. 401 si se rechaza |
| GET /auth/me | Bearer | 200, id_usuario para limitar el uso de IA |
| GET /vehiculos/1 | Bearer | 200, id_vehiculo, nombre y activo |
| GET /vehiculos/1/comandos | Bearer | 200, filas con id_vehiculo, id_comando, codigo, nombre y activo |
| POST /vehiculos/1/sensores/movimientos | Bearer y JSON con codigo entero e id_evento UUID v4 | 201, evento movimiento con unidad, código, UUID y timestamp. 403 sin permiso y 422 para un código rechazado |
| WSS /ws/vehiculos/1 | En Pages, primera trama con tipo autenticar y token | estado_actual al conectar. Las órdenes nuevas esperan movimiento, unidad, código y UUID coincidentes |
| POST /voice/interpret | Auxiliar independiente. Bearer y FormData con proveedor y un solo campo audio o texto | 200 con valido, transcripcion, codigo y duracion_ms. 413 tamaño/duración, 415 MIME, 422 entrada, 429 límite/cuota, 502 respuesta inválida, 503 configuración o acceso a la API, 504 timeout |

Se reutiliza la escritura virtual de 5.2, que registra y difunde sin enviar al dispositivo. **RDS conservará el origen SENSORES_5_2** porque el servicio existente lo establece. El UUID permite reconocer el ensayo en la consola. Una futura etiqueta de origen específica para voz requeriría un cambio aparte. Los mandos disponibles en AWS son la intersección del catálogo activo de la unidad y los siguientes códigos.

| Código | Acción | Frase |
|---|---|---|
| 1 | Avanzar | Avanza un poco |
| 2 | Retroceder | Muévete hacia atrás |
| 3 / 4 | Girar la cabina a derecha / izquierda | Gira la cabina a la derecha / Gira la cabina a la izquierda |
| 5 / 6 | Subir / bajar pala | Levanta el brazo / Baja la cuchara |
| 9 | DETENER | Detente / Detén todos los movimientos |
| 10 / 11 | Diagonal con una sola oruga | Diagonal izquierda / Diagonal derecha |
| 12 | Velocidad | Cambia la velocidad |
| 13 | Sonido | Toca la bocina |
| 15 | Luz | Alterna la luz |

**Voz natural.** Pulsa Grabar, expresa una sola intención y pulsa Finalizar. El límite técnico es de 60 segundos o 2 MB. Al vencer el tiempo se descarta el audio. Gemini y Groq interpretan el significado, incluidos infinitivos y opuestos explícitos. El ensayo de texto local sigue usando frases del catálogo. Revisa el sentido del giro antes de confirmar.

## Arranque local y servicio en EC2 Windows

Desde la raíz del repositorio, sirve el frontend con Live Server en el puerto 5500 o ejecuta:

```powershell
python -m http.server 5500 --bind 127.0.0.1 --directory frontend
```

Abre `http://127.0.0.1:5500`. Para configurar el auxiliar, conserva la estructura completa de este repositorio en EC2, ya que los validadores leen el catálogo compartido. En PowerShell, desde esa copia:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
notepad .env
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8001
```

Copia la plantilla únicamente en la primera instalación. El archivo `.env` queda fuera de Git. En Linux usa `.venv/bin/python`. Ejecuta un solo proceso del auxiliar para mantener dos límites locales por usuario en una ventana móvil de 60 segundos: ocho turnos de interpretación o conversación y, por separado, dieciséis fragmentos de transcripción. El silencio descartado localmente en el servidor no consume turnos. PyAV decodifica WebM, Ogg, MP4 o WAV y entrega WAV mono a 16 kHz al proveedor. Se comprueban los bytes, la duración decodificada, los tipos y el catálogo.

### Configurar un proveedor gratuito

**Gemini.** En AI Studio elige un proyecto sin facturación, crea la clave y copia su valor a `GEMINI_API_KEY` en EC2. Selecciona en tu cuenta un modelo que admita audio, salida JSON y entrada/salida en el plan gratuito. Copia el identificador en `GEMINI_MODEL`. El adaptador envía el audio con el SDK de Google en una petición. [Crear clave](https://aistudio.google.com/apikey) · [Audio](https://ai.google.dev/gemini-api/docs/audio) · [Precios por modelo](https://ai.google.dev/gemini-api/docs/pricing)

**Groq.** En una cuenta Free Plan crea una clave y asígnala a `GROQ_API_KEY`. Usa `GROQ_STT_MODEL=whisper-large-v3-turbo`. Elige en tu consola un modelo de chat gratuito con JSON Object y copia su ID en `GROQ_CHAT_MODEL`. Whisper transcribe primero y el modelo de chat interpreta después. Un 429 se muestra al operador para que vuelva a habilitar manualmente una vez disponible la cuota. [Crear clave](https://console.groq.com/keys) · [Transcripción](https://console.groq.com/docs/speech-to-text) · [Cuotas](https://console.groq.com/docs/rate-limits) · [Salida estructurada](https://console.groq.com/docs/structured-outputs)

Basta configurar el proveedor que vayas a probar. Comprueba el nivel gratuito directamente en tu cuenta. EC2 y RDS tienen costos independientes.

### Probar Swagger y publicar el auxiliar por HTTPS

1. En EC2 abre `http://127.0.0.1:8001/docs`. Usa el Swagger existente del carrito para iniciar sesión con una cuenta de la unidad 1. En el Swagger del auxiliar pulsa **Authorize** e introduce el bearer. Prueba `POST /voice/interpret` con proveedor y texto «levanta el brazo» (desmarca el campo vacío de audio). Espera código de cadena `"5"` y entre 500 y 1000 ms. Prueba después con un archivo de voz corto.
2. Mantén Uvicorn escuchando en loopback. Configúralo como proceso persistente con el administrador de servicios de tu instancia, directorio de trabajo `backend` y la misma línea de arranque. Agrega al proxy HTTPS del dominio existente **solo la coincidencia exacta /voice/interpret** hacia `http://127.0.0.1:8001`. Mantén la ruta completa, acepta POST y OPTIONS y conserva Authorization, Content-Type y Origin. Fija el límite del cuerpo en 2.1 MB y timeout superior a 35 s. Conserva la configuración de REST y el upgrade WSS.
3. Si el proxy existente es Caddy, esta directiva dentro del bloque HTTPS enruta el auxiliar. Debe preceder al manejador general en la cadena efectiva. Valida el archivo completo antes de recargar el proxy.
   ```caddyfile
   handle /voice/interpret {
       reverse_proxy 127.0.0.1:8001
   }
   ```
4. Desde Pages, selecciona proveedor e inicia sesión. Comprueba el preflight del origen `https://a-common-person.github.io` y la respuesta de la ruta pública. El auxiliar ya admite ese origen. El puerto 8001 permanece privado. La clave y los tokens se mantienen fuera de Pages, del historial y de las capturas.

## Pruebas y entrega

Desde la raíz ejecuta `node --test tests/control.test.js` y, con el entorno del auxiliar, `python -m unittest discover -s tests -v`. Las pruebas usan audio generado y dobles de proveedor y transporte. Se comprueban frases, tipos, códigos, rechazo, exceso de tamaño y duración, silencio, autenticación, timeout, cuota y STOP.

| Prueba de operador | Qué observar |
|---|---|
| A · Voz real | En Chrome/Edge de escritorio, Chrome Android o Safari iOS por HTTPS, concede micrófono y pronuncia una frase. Registra navegador, proveedor, transcripción y latencia. Prueba permiso denegado y usa texto como alternativa. |
| B · Catálogo y WSS | En otro equipo abre Postman → New → WebSocket → `wss://vehiculo-iot-erik.duckdns.org/ws/vehiculos/1`. Conecta antes de confirmar. Para cada código activo, compara HTTP 201 y evento movimiento por UUID, código, unidad y hora. Comprueba por separado el UUID de DETENER. |
| C · Rechazos | Prueba silencio, conversación casual, ruido, negación y dos órdenes en una frase. Revisa el mensaje y que no se inicie movimiento. Prueba varias voces y acentos. |
| D · Fallos | Agota o simula la cuota, corta WSS y simula REST fallido. Observa desarme, cancelación y STOP cuando REST esté disponible. Reconectar el monitor requiere volver a habilitar para publicar. |
| E · Pantallas | Prueba orientación vertical y escritorio, teclado, Escape, caducidad, pantalla oculta y cancelación durante la interpretación. |

**GitHub Pages** usa la rama main y la carpeta raíz. El índice dirige al frontend y Jekyll excluye backend, pruebas y documentación del sitio. La configuración y los dos adaptadores sí están en el repositorio de código.

La plataforma solicita únicamente el enlace al repositorio, el enlace HTTPS y conclusiones. Para escribirlas con resultados reales, anota cuántas frases acertó la IA, tiempos observados, qué se rechazó, qué ocurrió al perder conexión y cuáles eventos coincidieron en Postman. Distingue las mediciones locales de las mediciones con el proveedor real.

## Integración futura con CONTROL

Añadir voz como cuarta fuente seleccionable junto al joystick, cámara y sensores. Cada fuente entrega una propuesta con código original para la unidad. Un único controlador debe poseer el envío REST. Al cambiar de fuente, invalidar la generación pendiente, cancelar micrófono o sensores, emitir DETENER, comprobar el acuse y habilitar manualmente la nueva fuente. Conservar el monitor WSS y el catálogo comunes. Antes de integrar hardware se requieren watchdog independiente y parada física. Esta práctica se limita a la unidad virtual.
