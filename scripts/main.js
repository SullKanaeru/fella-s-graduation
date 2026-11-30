      const canvas = document.getElementById("stage");
      const ctx = canvas.getContext("2d", { alpha: false });
      const bqImg = document.getElementById("bouquet-img");
      const sullkaenImg = document.getElementById("sullkaen-img");

      const uiChapter = document.getElementById("narrative-chapter");
      const uiNarrative = document.getElementById("narrative-text");
      const uiHint = document.getElementById("hint");
      const uiStatus = document.getElementById("status-counter");
      const savePhotoBtn = document.getElementById("save-photo-btn");
      const closePhotoBtn = document.getElementById("close-photo-btn");
      const audioBtn = document.getElementById("audio-btn");
      const bgmAudio = document.getElementById("bgm-audio");
      const makeLoopAudio = (src) => {
        const a = new Audio(src);
        a.loop = true;
        a.preload = "none";
        a.volume = 0;
        return a;
      };
      const rainAudio = makeLoopAudio("assets/audio/sound/rain.mp3");
      const footstepAudio = makeLoopAudio("assets/audio/sound/footstep.mp3");
      const midnightAudio = makeLoopAudio("assets/audio/sound/midnight-ambient.mp3");
      const stormAudio = makeLoopAudio("assets/audio/sound/storm.mp3");
      const fastPlaneAudio = makeLoopAudio("assets/audio/sound/fast-airplane.mp3");
      const slowPlaneAudio = makeLoopAudio("assets/audio/sound/slow-airplane.mp3");
      const morningBirdAudio = makeLoopAudio("assets/audio/sound/morning-bird.mp3");
      const windGrassAudio = makeLoopAudio("assets/audio/sound/wind-rustling-grass.mp3");
      const bgmPart1 = makeLoopAudio("assets/audio/sound/bgm-part1.mp3");
      const bgmPart2 = makeLoopAudio("assets/audio/sound/bgm-part2.mp3");
      const bgmPart3 = makeLoopAudio("assets/audio/sound/bgm-part3.mp3");
      const bgmPart4 = makeLoopAudio("assets/audio/sound/bgm-part4.mp3");
      let bgmPartsFailed = false;
      let bgmPart4Failed = false;
      [bgmPart1, bgmPart2, bgmPart3].forEach((b) =>
        b.addEventListener("error", () => {
          bgmPartsFailed = true;
        }),
      );
      bgmPart4.addEventListener("error", () => {
        bgmPart4Failed = true;
      });
      const loopAudios = [
        rainAudio,
        footstepAudio,
        midnightAudio,
        stormAudio,
        fastPlaneAudio,
        slowPlaneAudio,
        morningBirdAudio,
        windGrassAudio,
        bgmPart1,
        bgmPart2,
        bgmPart3,
        bgmPart4,
      ];
      const landscapeLock = document.getElementById("landscape-lock");
      let isPortraitLocked = false;

      // =========================================================================
      // SOUND ENGINE (Web Audio API + Optional bgm.mp3 Fallback)
      // =========================================================================
      const SFX = {
        ctx: null,
        master: null,
        reverbIn: null,
        noiseBuf: null,
        rainGain: null,
        rainFilter: null,
        windGain: null,
        windFilter: null,
        brushGain: null,
        brushFilter: null,
        ready: false,
        muted: false,
        bgSuspended: false,
        hasExternalBgm: false,
        bgmFailed: false,
        bgmTimer: 0,
        bgmStep: 0,
        lastFloraAt: 0,
        lastPetalAt: 0,
        bufCache: {},
        slingshotSegs: null,
        slingshotFallback: makeLoopAudio("assets/audio/sound/slingshot.mp3"),
        activeSlingshotStop: null,
        activeOneShots: [],

        stopSlingshot() {
          if (this.activeSlingshotStop) {
            try {
              this.activeSlingshotStop();
            } catch (_) {}
            this.activeSlingshotStop = null;
          }
        },

        stopOneShots() {
          this.stopSlingshot();
          this.activeOneShots.forEach((stopFn) => {
            try {
              stopFn();
            } catch (_) {}
          });
          this.activeOneShots.length = 0;
        },

        preloadBuffer(src, onDecoded) {
          if (!this.ctx || this.bufCache[src] !== undefined) return;
          this.bufCache[src] = null;
          fetch(encodeURI(src))
            .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
            .then((ab) => this.ctx.decodeAudioData(ab))
            .then((buf) => {
              this.bufCache[src] = buf;
              if (onDecoded) onDecoded(buf);
            })
            .catch(() => {
              this.bufCache[src] = false;
            });
        },

        analyzeSlingshot(buf) {
          const data = buf.getChannelData(0);
          const sr = buf.sampleRate;
          const win = Math.max(1, Math.floor(sr * 0.02));
          const segs = [];
          let inSeg = false;
          let segStart = 0;
          let silentWins = 0;
          for (let i = 0; i < data.length; i += win) {
            let sum = 0;
            const end = Math.min(data.length, i + win);
            for (let j = i; j < end; j++) sum += data[j] * data[j];
            const rms = Math.sqrt(sum / Math.max(1, end - i));
            if (rms > 0.018) {
              if (!inSeg) {
                inSeg = true;
                segStart = Math.max(0, i / sr - 0.02);
              }
              silentWins = 0;
            } else if (inSeg) {
              silentWins++;
              if (silentWins >= 8) {
                const segEnd = Math.min(buf.duration, i / sr);
                if (segEnd - segStart > 0.12)
                  segs.push({ start: segStart, end: segEnd });
                inSeg = false;
              }
            }
          }
          if (inSeg) {
            const segEnd = buf.duration;
            if (segEnd - segStart > 0.12)
              segs.push({ start: segStart, end: segEnd });
          }
          if (segs.length >= 3) {
            this.slingshotSegs = [segs[0], segs[1], segs[segs.length - 1]];
          } else if (segs.length === 2) {
            this.slingshotSegs = [segs[0], segs[0], segs[1]];
          } else {
            const d = buf.duration;
            this.slingshotSegs = [
              { start: 0, end: d * 0.34 },
              { start: d * 0.34, end: d * 0.68 },
              { start: d * 0.68, end: d },
            ];
          }
        },

        playFile(src, vol = 0.5, slice = null, maxDur = 0) {
          if (
            this.muted ||
            this.bgSuspended ||
            document.hidden ||
            isPortraitLocked
          )
            return;
          if (this.ctx && this.ctx.state === "suspended") {
            this.ctx.resume().catch(() => {});
          }
          const cached = this.bufCache[src];
          if (cached && this.ctx && this.master) {
            const node = this.ctx.createBufferSource();
            node.buffer = cached;
            const g = this.ctx.createGain();
            const now = this.ctx.currentTime;
            g.gain.setValueAtTime(vol, now);
            node.connect(g);
            g.connect(this.master);
            if (slice) {
              const dur = Math.max(0.05, slice.end - slice.start);
              node.start(now, slice.start, dur);
            } else if (maxDur > 0) {
              const fadeDur = Math.min(1.6, maxDur * 0.45);
              const fadeStart = Math.max(0.08, maxDur - fadeDur);
              g.gain.setValueAtTime(Math.max(0.0001, vol), now + fadeStart);
              g.gain.exponentialRampToValueAtTime(0.0001, now + maxDur);
              node.start(now, 0, maxDur + 0.08);
            } else {
              node.start(now);
            }
            this.activeOneShots.push(() => {
              try {
                node.stop();
              } catch (_) {}
            });
            return;
          }
          if (this.ctx && cached === undefined) {
            this.preloadBuffer(src);
          }
          // Fallback HTMLAudio (bekerja langsung meski dibuka lewat file://)
          const aud = new Audio(src);
          aud.volume = Math.max(0, Math.min(1, vol));
          let fadeIv = null;
          let fadeTimer = null;
          const stopAud = () => {
            if (fadeTimer) clearTimeout(fadeTimer);
            if (fadeIv) clearInterval(fadeIv);
            try {
              aud.pause();
            } catch (_) {}
          };
          this.activeOneShots.push(stopAud);
          if (slice && slice.fracStart !== undefined) {
            aud.addEventListener("loadedmetadata", () => {
              const d = aud.duration || 1;
              const s = d * slice.fracStart;
              const e = d * slice.fracEnd;
              aud.currentTime = s;
              aud.play().catch(() => {});
              fadeTimer = setTimeout(stopAud, Math.max(120, (e - s) * 1000));
            });
          } else {
            aud.play().catch(() => {});
            if (maxDur > 0) {
              const fadeMs = Math.max(350, Math.min(1600, maxDur * 450));
              const startFadeAt = Math.max(80, maxDur * 1000 - fadeMs);
              fadeTimer = setTimeout(() => {
                const t0 = performance.now();
                const v0 = aud.volume;
                fadeIv = setInterval(() => {
                  const p = Math.min(1, (performance.now() - t0) / fadeMs);
                  aud.volume = Math.max(0, v0 * (1 - p) * (1 - p));
                  if (p >= 1) stopAud();
                }, 25);
              }, startFadeAt);
            }
          }
        },

        playSlingshotPart(idx) {
          if (
            this.muted ||
            this.bgSuspended ||
            document.hidden ||
            isPortraitLocked
          )
            return;
          this.stopSlingshot();

          const src = "assets/audio/sound/slingshot.mp3";
          const vol = idx === 2 ? 0.56 : 0.42;
          const cached = this.bufCache[src];
          if (cached && this.ctx && this.master) {
            if (!this.slingshotSegs) this.analyzeSlingshot(cached);
            const slice = this.slingshotSegs[idx];
            const node = this.ctx.createBufferSource();
            node.buffer = cached;
            const g = this.ctx.createGain();
            g.gain.setValueAtTime(vol, this.ctx.currentTime);
            node.connect(g);
            g.connect(this.master);
            const dur = Math.max(0.05, slice.end - slice.start);
            node.start(this.ctx.currentTime, slice.start, dur);
            this.activeSlingshotStop = () => {
              try {
                node.stop();
              } catch (_) {}
            };
            return;
          }
          if (this.ctx && cached === undefined) {
            this.preloadBuffer(src, (buf) => this.analyzeSlingshot(buf));
          }

          // Fallback HTMLAudio yang sudah di-preload agar tidak telat di tarikan pertama
          const aud = this.slingshotFallback;
          aud.loop = false;
          aud.volume = vol;
          const fracs = [
            [0.0, 0.32],
            [0.33, 0.65],
            [0.67, 1.0],
          ];
          const [fStart, fEnd] = fracs[idx];
          let timer = null;
          const playFromLoaded = () => {
            const d = aud.duration || 1;
            const s = d * fStart;
            const e = d * fEnd;
            aud.currentTime = s;
            aud.play().catch(() => {});
            timer = setTimeout(
              () => {
                try {
                  aud.pause();
                } catch (_) {}
              },
              Math.max(120, (e - s) * 1000),
            );
          };
          this.activeSlingshotStop = () => {
            if (timer) clearTimeout(timer);
            try {
              aud.pause();
            } catch (_) {}
          };
          if (
            aud.readyState >= 1 &&
            isFinite(aud.duration) &&
            aud.duration > 0
          ) {
            playFromLoaded();
          } else {
            aud.addEventListener("loadedmetadata", playFromLoaded, {
              once: true,
            });
          }
        },

        init() {
          if (!this.ctx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return;
            this.ctx = new AC();

            const comp = this.ctx.createDynamicsCompressor();
            comp.threshold.value = -16;
            comp.ratio.value = 4;

            this.master = this.ctx.createGain();
            this.master.gain.value = this.muted ? 0 : 0.85;
            this.master.connect(comp);
            comp.connect(this.ctx.destination);

            // Ambient hall reverb (dual filtered stereo-like feedback delay)
            this.reverbIn = this.ctx.createGain();
            this.reverbIn.gain.value = 0.38;
            const revLP = this.ctx.createBiquadFilter();
            revLP.type = "lowpass";
            revLP.frequency.value = 2100;
            const d1 = this.ctx.createDelay(1.0);
            const d2 = this.ctx.createDelay(1.0);
            d1.delayTime.value = 0.19;
            d2.delayTime.value = 0.31;
            const fb1 = this.ctx.createGain();
            const fb2 = this.ctx.createGain();
            fb1.gain.value = 0.32;
            fb2.gain.value = 0.28;
            this.reverbIn.connect(d1);
            this.reverbIn.connect(d2);
            d1.connect(fb1);
            fb1.connect(revLP);
            d2.connect(fb2);
            fb2.connect(revLP);
            revLP.connect(d2);
            revLP.connect(this.master);

            // 3-second warm pink noise buffer for rain, wind, brush, thunder
            const sr = this.ctx.sampleRate;
            const len = sr * 3;
            this.noiseBuf = this.ctx.createBuffer(1, len, sr);
            const data = this.noiseBuf.getChannelData(0);
            let b0 = 0,
              b1 = 0,
              b2 = 0,
              b3 = 0,
              b4 = 0,
              b5 = 0,
              b6 = 0;
            for (let i = 0; i < len; i++) {
              const white = Math.random() * 2 - 1;
              b0 = 0.99886 * b0 + white * 0.0555179;
              b1 = 0.99332 * b1 + white * 0.0750759;
              b2 = 0.969 * b2 + white * 0.153852;
              b3 = 0.8665 * b3 + white * 0.3104856;
              b4 = 0.55 * b4 + white * 0.5329522;
              b5 = -0.7616 * b5 - white * 0.016898;
              data[i] =
                (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.05;
              b6 = white * 0.115926;
            }

            const makeLoop = (type, freq, q) => {
              const src = this.ctx.createBufferSource();
              src.buffer = this.noiseBuf;
              src.loop = true;
              const flt = this.ctx.createBiquadFilter();
              flt.type = type;
              flt.frequency.value = freq;
              flt.Q.value = q;
              const g = this.ctx.createGain();
              g.gain.value = 0;
              src.connect(flt);
              flt.connect(g);
              g.connect(this.master);
              src.start();
              return { flt, g };
            };

            const rain = makeLoop("lowpass", 1450, 0.7);
            this.rainFilter = rain.flt;
            this.rainGain = rain.g;

            const wind = makeLoop("bandpass", 360, 1.3);
            this.windFilter = wind.flt;
            this.windGain = wind.g;

            const brush = makeLoop("bandpass", 1100, 1.1);
            this.brushFilter = brush.flt;
            this.brushGain = brush.g;

            this.ready = true;
            this.attachLoopGains();
            this.preloadBuffer("assets/audio/sound/slingshot.mp3", (buf) =>
              this.analyzeSlingshot(buf),
            );
            this.preloadBuffer("assets/audio/sound/paper-burn.mp3");
            this.preloadBuffer("assets/audio/sound/water-splash.mp3");
            this.preloadBuffer("assets/audio/sound/firework.mp3");
            this.preloadBuffer("assets/audio/sound/wind-blow.mp3");
            this.preloadBuffer("assets/audio/sound/folding paper.mp3");
            this.preloadBuffer("assets/audio/sound/female exhale.mp3");
            this.preloadBuffer("assets/audio/sound/celestial-chime.mp3");
            this.preloadBuffer("assets/audio/sound/Swell Pad.mp3");
            this.updateButton();
            if (typeof unlockAndRetryStoryAudio === "function") {
              unlockAndRetryStoryAudio();
            }
          }
          if (
            this.ctx &&
            this.ctx.state === "suspended" &&
            !this.bgSuspended &&
            !document.hidden &&
            !isPortraitLocked
          ) {
            this.ctx.resume().catch(() => {});
          }
          if (
            this.hasExternalBgm &&
            !this.bgmFailed &&
            !this.muted &&
            !this.bgSuspended &&
            !document.hidden &&
            !isPortraitLocked &&
            bgmAudio.paused
          ) {
            bgmAudio.volume = 0.36;
            bgmAudio.play().catch(() => {});
          }
        },

        suspendForBackground() {
          this.bgSuspended = true;
          if (this.master && this.ctx) {
            try {
              this.master.gain.cancelScheduledValues(this.ctx.currentTime);
              this.master.gain.setValueAtTime(0, this.ctx.currentTime);
            } catch (_) {}
          }
          if (this.ctx && this.ctx.state === "running") {
            this.ctx.suspend().catch(() => {});
          }
          if (!bgmAudio.paused) {
            bgmAudio.pause();
          }
          loopAudios.forEach((a) => {
            if (!a.paused) a.pause();
          });
          if (typeof pauseStoryAudio === "function") pauseStoryAudio();
        },

        resumeFromBackground() {
          if (document.hidden || isPortraitLocked) return;
          this.bgSuspended = false;
          if (this.master && this.ctx) {
            this.master.gain.setTargetAtTime(
              this.muted ? 0 : 0.85,
              this.ctx.currentTime,
              0.05,
            );
          }
          if (this.ctx && this.ctx.state === "suspended") {
            this.ctx.resume().catch(() => {});
          }
          if (
            this.hasExternalBgm &&
            !this.bgmFailed &&
            !this.muted &&
            bgmAudio.paused
          ) {
            bgmAudio.volume = 0.36;
            bgmAudio.play().catch(() => {});
          }
          if (typeof resumeStoryAudio === "function") resumeStoryAudio();
        },

        toggleMute() {
          this.init();
          this.muted = !this.muted;
          if (this.master && this.ctx) {
            this.master.gain.setTargetAtTime(
              this.muted ? 0 : 0.85,
              this.ctx.currentTime,
              0.08,
            );
          }
          if (this.hasExternalBgm && !this.bgmFailed) {
            if (this.muted) bgmAudio.pause();
            else {
              bgmAudio.volume = 0.36;
              bgmAudio.play().catch(() => {});
            }
          }
          if (this.muted) {
            loopAudios.forEach((a) => {
              if (!a.paused) a.pause();
            });
            if (typeof pauseStoryAudio === "function") pauseStoryAudio();
          } else {
            if (typeof resumeStoryAudio === "function") resumeStoryAudio();
          }
          this.updateButton();
        },

        attachLoopGains() {
          if (!this.ctx || !this.master) return;
          const bindGain = (aud, initVol = 0) => {
            if (!aud || aud._gainNode) return;
            try {
              const src = this.ctx.createMediaElementSource(aud);
              const g = this.ctx.createGain();
              g.gain.value = initVol;
              src.connect(g);
              g.connect(this.master);
              aud._gainNode = g;
              aud._vol = initVol;
              aud.volume = 1;
            } catch (_) {}
          };
          loopAudios.forEach((a) => bindGain(a, 0));
          bindGain(bgmAudio, 0.36);
        },

        updateButton() {
          if (!this.ready) audioBtn.textContent = "Suara: Sentuh Layar";
          else
            audioBtn.textContent = this.muted ? "Suara: Bisu" : "Suara: Nyala";
          audioBtn.classList.toggle("muted", this.muted);
        },

        playTone(
          freq,
          {
            type = "sine",
            gain = 0.12,
            attack = 0.015,
            decay = 0.9,
            endFreq = null,
            reverb = true,
            detune = 0,
          } = {},
        ) {
          if (
            !this.ready ||
            this.muted ||
            this.bgSuspended ||
            document.hidden ||
            isPortraitLocked ||
            !this.ctx
          )
            return;
          const now = this.ctx.currentTime;
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = type;
          osc.frequency.setValueAtTime(freq, now);
          if (endFreq) {
            osc.frequency.exponentialRampToValueAtTime(
              Math.max(20, endFreq),
              now + attack + decay,
            );
          }
          if (detune) osc.detune.setValueAtTime(detune, now);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(gain, now + attack);
          g.gain.exponentialRampToValueAtTime(0.0001, now + attack + decay);
          const warm = this.ctx.createBiquadFilter();
          warm.type = "lowpass";
          warm.frequency.value = 1400;
          osc.connect(warm);
          warm.connect(g);
          g.connect(this.master);
          if (reverb && this.reverbIn) g.connect(this.reverbIn);
          osc.start(now);
          osc.stop(now + attack + decay + 0.05);
        },

        playNoise(
          duration,
          {
            filterType = "bandpass",
            freq = 600,
            endFreq = null,
            q = 1,
            gain = 0.18,
            attack = 0.02,
            reverb = false,
          } = {},
        ) {
          if (
            !this.ready ||
            this.muted ||
            this.bgSuspended ||
            document.hidden ||
            isPortraitLocked ||
            !this.ctx ||
            !this.noiseBuf
          )
            return;
          const now = this.ctx.currentTime;
          const src = this.ctx.createBufferSource();
          src.buffer = this.noiseBuf;
          src.loop = true;
          const flt = this.ctx.createBiquadFilter();
          flt.type = filterType;
          flt.frequency.setValueAtTime(freq, now);
          if (endFreq) {
            flt.frequency.exponentialRampToValueAtTime(
              Math.max(40, endFreq),
              now + duration,
            );
          }
          flt.Q.value = q;
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(gain, now + attack);
          g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
          src.connect(flt);
          flt.connect(g);
          g.connect(this.master);
          if (reverb && this.reverbIn) g.connect(this.reverbIn);
          src.start(now, rand(0, 1.5));
          src.stop(now + duration + 0.05);
        },

        // --- SFX PER BABAK ---
        paperFold(maxDur = 2.0) {
          this.playFile("assets/audio/sound/folding paper.mp3", 0.52, null, maxDur);
        },
        paperBurn(vol = 0.95) {
          this.playFile("assets/audio/sound/paper-burn.mp3", vol);
        },
        paperTear() {
          // Suara robekan serat kertas tajam berlapis saat menabrak awan badai
          this.playNoise(0.09, {
            filterType: "highpass",
            freq: 1850,
            endFreq: 950,
            q: 1.4,
            gain: 0.28,
            attack: 0.003,
          });
          this.playNoise(0.28, {
            filterType: "bandpass",
            freq: 2500,
            endFreq: 820,
            q: 2.3,
            gain: 0.34,
            attack: 0.006,
            reverb: true,
          });
          setTimeout(() => {
            this.playNoise(0.16, {
              filterType: "bandpass",
              freq: 1650,
              endFreq: 680,
              q: 1.9,
              gain: 0.24,
              attack: 0.005,
            });
          }, 85);
        },
        paperDry() {
          this.playTone(329.63, {
            type: "sine",
            gain: 0.042,
            attack: 0.04,
            decay: 0.75,
          });
          setTimeout(
            () =>
              this.playTone(392.0, {
                type: "sine",
                gain: 0.038,
                attack: 0.04,
                decay: 0.9,
              }),
            90,
          );
        },
        paperDiscover() {
          [293.66, 369.99, 440.0].forEach((f, i) =>
            setTimeout(
              () =>
                this.playTone(f, {
                  type: "sine",
                  gain: 0.042,
                  attack: 0.04,
                  decay: 1.0,
                }),
              i * 75,
            ),
          );
        },
        starConnect(idx) {
          const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
          const f = scale[idx % scale.length];
          this.playTone(f, {
            type: "sine",
            gain: 0.046,
            attack: 0.04,
            decay: 0.95,
          });
        },
        constellationComplete() {
          this.playFile("assets/audio/sound/celestial-chime.mp3", 0.34, null, 3.6);
          [261.63, 329.63, 392.0, 523.25].forEach((f, i) =>
            setTimeout(
              () =>
                this.playTone(f, {
                  type: "sine",
                  gain: 0.032,
                  attack: 0.045,
                  decay: 1.5,
                }),
              i * 85,
            ),
          );
        },
        windBoost() {
          this.playNoise(0.55, {
            filterType: "bandpass",
            freq: 450,
            endFreq: 1600,
            q: 2.2,
            gain: 0.16,
            reverb: true,
          });
          this.playTone(659.25, {
            type: "sine",
            gain: 0.08,
            decay: 0.85,
            endFreq: 987.77,
          });
        },
        thunderHit() {
          this.playNoise(0.85, {
            filterType: "lowpass",
            freq: 220,
            endFreq: 75,
            q: 0.8,
            gain: 0.34,
            attack: 0.01,
            reverb: true,
          });
          this.playTone(88, {
            type: "triangle",
            gain: 0.16,
            decay: 0.45,
            endFreq: 42,
            reverb: false,
          });
        },
        orbCatch(count) {
          const scale = [293.66, 329.63, 392.0, 440.0, 493.88, 523.25];
          const f = scale[(Math.max(1, count) - 1) % scale.length];
          this.playTone(f, {
            type: "sine",
            gain: 0.048,
            attack: 0.04,
            decay: 0.95,
          });
        },
        land() {
          this.playNoise(0.32, {
            filterType: "lowpass",
            freq: 280,
            endFreq: 110,
            gain: 0.16,
            attack: 0.01,
          });
          this.playTone(110, {
            type: "sine",
            gain: 0.1,
            decay: 0.35,
            endFreq: 65,
            reverb: false,
          });
        },
        flowerBloom(idx) {
          const now = performance.now();
          if (now - this.lastFloraAt < 120) return;
          this.lastFloraAt = now;
          const notes = [261.63, 293.66, 329.63, 392.0, 440.0];
          this.playTone(notes[idx % notes.length], {
            type: "sine",
            gain: 0.032,
            attack: 0.045,
            decay: 0.65,
          });
        },
        waterSplash() {
          this.playFile("assets/audio/sound/water-splash.mp3", 0.95);
        },
        roseBloomDone() {
          this.playFile("assets/audio/sound/celestial-chime.mp3", 0.36, null, 3.2);
          [261.63, 329.63, 392.0, 493.88].forEach((f, i) =>
            setTimeout(
              () =>
                this.playTone(f, {
                  type: "sine",
                  gain: 0.032,
                  attack: 0.045,
                  decay: 1.6,
                }),
              i * 100,
            ),
          );
        },
        lanternRelease() {
          this.playNoise(0.5, {
            filterType: "bandpass",
            freq: 320,
            endFreq: 900,
            q: 1.5,
            gain: 0.14,
            attack: 0.04,
            reverb: true,
          });
          this.playTone(440, { type: "sine", gain: 0.075, decay: 1.2 });
          setTimeout(
            () =>
              this.playTone(659.25, { type: "sine", gain: 0.06, decay: 1.4 }),
            80,
          );
        },
        petalGather(count) {
          const now = performance.now();
          if (now - this.lastPetalAt < 90) return;
          this.lastPetalAt = now;
          const scale = [329.63, 392.0, 440.0, 493.88, 523.25];
          this.playTone(scale[count % scale.length], {
            type: "sine",
            gain: 0.034,
            attack: 0.04,
            decay: 0.7,
          });
        },
        bouquetCharge(dur = 2.4) {
          if (
            !this.ready ||
            this.muted ||
            this.bgSuspended ||
            document.hidden ||
            isPortraitLocked ||
            !this.ctx
          )
            return;
          const now = this.ctx.currentTime;
          // Riser pusaran energi kelopak menuju ledakan halus
          this.playNoise(dur, {
            filterType: "bandpass",
            freq: 220,
            endFreq: 2100,
            q: 2.0,
            gain: 0.2,
            attack: dur * 0.72,
            reverb: true,
          });
          // Sub-swell naik dari C3 ke C4 menjelang puncak
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = "sine";
          osc.frequency.setValueAtTime(130.81, now);
          osc.frequency.exponentialRampToValueAtTime(261.63, now + dur);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.exponentialRampToValueAtTime(0.11, now + dur * 0.88);
          g.gain.exponentialRampToValueAtTime(0.0001, now + dur + 0.08);
          osc.connect(g);
          g.connect(this.master);
          osc.start(now);
          osc.stop(now + dur + 0.12);
        },
        bouquetPopup() {
          this.playFile("assets/audio/sound/celestial-chime.mp3", 0.38, null, 3.2);
          [261.63, 329.63, 392.0, 493.88, 523.25].forEach((f, i) =>
            setTimeout(
              () =>
                this.playTone(f, {
                  type: "sine",
                  gain: 0.035,
                  attack: 0.045,
                  decay: 1.8,
                }),
              i * 75,
            ),
          );
        },
        togaThrow() {
          this.playNoise(0.28, {
            filterType: "bandpass",
            freq: 380,
            endFreq: 1150,
            q: 1.4,
            gain: 0.14,
            attack: 0.01,
          });
        },
        fireworkPop() {
          this.playFile("assets/audio/sound/firework.mp3", 0.46);
        },
        exhale() {
          this.playFile("assets/audio/sound/female exhale.mp3", 0.54);
        },
        windBlow(vol = 0.58) {
          this.playFile("assets/audio/sound/wind-blow.mp3", vol);
        },
        swellPad(vol = 0.28) {
          this.playFile("assets/audio/sound/Swell Pad.mp3", vol, null, 2.8);
        },
        slingshotPull() {
          this.playSlingshotPart(0);
        },
        slingshotStretch() {
          this.playSlingshotPart(1);
        },
        slingshotRelease() {
          this.playSlingshotPart(2);
        },
        cameraShutter() {
          this.playNoise(0.045, {
            filterType: "highpass",
            freq: 1900,
            gain: 0.22,
            attack: 0.002,
          });
          setTimeout(
            () =>
              this.playNoise(0.055, {
                filterType: "bandpass",
                freq: 1400,
                q: 2,
                gain: 0.18,
                attack: 0.002,
              }),
            65,
          );
        },

        updateAmbient(dt, actNum) {
          if (
            !this.ready ||
            !this.ctx ||
            this.bgSuspended ||
            document.hidden ||
            isPortraitLocked
          )
            return;
          const now = this.ctx.currentTime;

          const storyDuck =
            typeof isStoryAudioActive === "function" && isStoryAudioActive();
          const ambDuck = storyDuck ? 0.36 : 1;
          const bgmDuck = storyDuck ? 0.35 : 1;

          // 1. Rain loop (Act 1 — meredam/kedap saat karakter sedang berjalan agar langkah & cipratan terdengar jelas)
          const act1Walking =
            actNum === 1 && act1WalkSpeed > 42 && !isTransitioning;
          let targetRain = 0;
          let targetRainFreq = 1400;
          if (actNum === 1) {
            targetRain = (act1Walking ? 0.015 : 0.045) * rainOpacity * ambDuck;
            targetRainFreq = act1Walking || input.isDown ? 360 : 950;
          }
          this.rainGain.gain.setTargetAtTime(targetRain, now, 0.16);
          this.rainFilter.frequency.setTargetAtTime(targetRainFreq, now, 0.16);

          // 2. Wind loop (Act 4, 5, 6, 8, 9)
          let targetWind = 0;
          let targetWindFreq = 350;
          const exitMul = isTransitioning ? Math.max(0, 1 - transProg) : 1;
          if (actNum === 4) {
            targetWind = (0.06 + act4Thrust * 0.32) * exitMul;
            targetWindFreq = 250 + act4Thrust * 950;
          } else if (actNum === 5) {
            targetWind =
              (0.05 +
                Math.min(
                  0.08,
                  Math.hypot(airplane.vx, airplane.vy) * 0.00018,
                )) *
              exitMul;
            targetWindFreq = 360 + Math.min(260, Math.abs(airplane.vx) * 0.35);
          } else if (actNum === 6 || actNum === 8) {
            targetWind = 0.025 * exitMul;
            targetWindFreq = 280;
          } else if (actNum === 9) {
            const moveSpd = input.isDown
              ? Math.min(1, Math.hypot(input.vx, input.vy) / 900)
              : 0;
            targetWind = (0.03 + moveSpd * 0.12) * exitMul;
            targetWindFreq = 320 + moveSpd * 480;
          }
          this.windGain.gain.setTargetAtTime(targetWind * ambDuck, now, 0.16);
          this.windFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.16);

          // 3. Soft brush / ember loop (Act 6, 7, 8 held)
          let targetBrush = 0;
          if (
            actNum === 6 &&
            input.isDown &&
            !isTransitioning &&
            input.y >= act6HillY(input.x) - 32
          ) {
            const drag = Math.min(
              1,
              Math.hypot(input.x - input.px, input.y - input.py) / 18,
            );
            targetBrush = drag > 0.04 ? 0.035 + drag * 0.095 : 0.012;
            if (this.brushFilter) {
              this.brushFilter.frequency.setTargetAtTime(
                850 + drag * 950,
                now,
                0.06,
              );
            }
          } else if (actNum === 8 && act8Held && !isTransitioning) {
            targetBrush = 0.025 + act8Held.charge * 0.03;
          }
          this.brushGain.gain.setTargetAtTime(targetBrush, now, 0.08);

          // 3b. External Ambient Loops (dikendalikan lewat Web Audio GainNode agar volume akurat di iPhone/iOS)
          const updateTrack = (aud, targetVol, fadeSpd) => {
            if (
              this.muted ||
              this.bgSuspended ||
              document.hidden ||
              isPortraitLocked
            ) {
              if (!aud.paused) aud.pause();
              return;
            }
            const curVol = aud._gainNode ? aud._vol || 0 : aud.volume;
            const nextVol = Math.max(
              0,
              Math.min(1, lerp(curVol, targetVol, Math.min(1, dt * fadeSpd))),
            );
            if (aud._gainNode && this.ctx) {
              aud._vol = nextVol;
              aud.volume = 1;
              aud._gainNode.gain.setTargetAtTime(
                nextVol,
                this.ctx.currentTime,
                0.04,
              );
            } else {
              aud.volume = nextVol;
            }
            if (targetVol > 0.01) {
              if (aud.paused) aud.play().catch(() => {});
            } else if (nextVol < 0.012 && !aud.paused) {
              if (aud._gainNode && this.ctx) {
                aud._vol = 0;
                aud._gainNode.gain.setValueAtTime(0, this.ctx.currentTime);
              } else {
                aud.volume = 0;
              }
              aud.pause();
            }
          };

          const rainTarget =
            (actNum === 1
              ? (act1Walking ? 0.04 : 0.11) * rainOpacity * exitMul
              : 0) * ambDuck;
          const footTarget =
            !isTransitioning &&
            (act1Walking ||
              (actNum === 8 && act8Cutscene >= 2.1 && act8Cutscene < 4.9))
              ? actNum === 1
                ? 0.85
                : 0.55
              : 0;
          const act8MornFade =
            actNum === 8 && act8Cutscene >= 26.9
              ? Math.max(0, 1 - (act8Cutscene - 26.9) / 3.8)
              : 1;
          const midnightTarget =
            (actNum === 3 || actNum === 5 || actNum === 6
              ? 0.1
              : actNum === 8
                ? 0.1 * act8MornFade
                : 0) * exitMul;
          const stormTarget =
            (actNum === 4 ? (0.24 + act4Thrust * 0.24) * exitMul : 0) * ambDuck;
          const fastPlaneTarget =
            (actNum === 4 ? (0.13 + act4Thrust * 0.16) * exitMul : 0) * ambDuck;
          const slowPlaneTarget =
            (actNum === 5
              ? 0.16 +
                Math.min(0.1, Math.hypot(airplane.vx, airplane.vy) * 0.0002)
              : actNum === 6 && !act6Landed
                ? 0.12
                : actNum === 3 && act3Cutscene >= 16.1 && act3Cutscene < 18.5
                  ? 0.18
                  : 0) *
            exitMul *
            ambDuck;
          const morningBirdTarget =
            (actNum === 8 && act8Cutscene >= 26.9
              ? Math.min(1, (act8Cutscene - 26.9) / 3.2) * 0.34
              : actNum === 9
                ? 0.22 * Math.min(1, actTime * 1.2)
                : 0) *
            exitMul *
            ambDuck;
          const windGrassTarget =
            (actNum === 8 && act8Cutscene >= 34.6
              ? Math.min(1, (act8Cutscene - 34.6) / 1.4) * 0.42 * exitMul
              : 0) * ambDuck;

          updateTrack(rainAudio, rainTarget, 3.0);
          updateTrack(footstepAudio, footTarget, 6.0);
          updateTrack(midnightAudio, midnightTarget, 1.8);
          updateTrack(stormAudio, stormTarget, 2.8);
          updateTrack(fastPlaneAudio, fastPlaneTarget, 3.2);
          updateTrack(slowPlaneAudio, slowPlaneTarget, 2.5);
          updateTrack(morningBirdAudio, morningBirdTarget, 2.0);
          updateTrack(windGrassAudio, windGrassTarget, 2.5);

          // 3c. 3-Phase MP3 BGM Crossfade (Babak 1-4: Promises to Keep -> Babak 5-8: Heartwarming -> Babak 9-10: Eternal Hope)
          const useLayeredBgm =
            !bgmPartsFailed && (!this.hasExternalBgm || this.bgmFailed);
          const useAct10CheerfulSynth = actNum === 10 && bgmPart4Failed;
          if (useLayeredBgm) {
            updateTrack(bgmPart1, (actNum <= 4 ? 0.28 : 0) * bgmDuck, 1.8);
            updateTrack(
              bgmPart2,
              (actNum >= 5 && actNum <= 8 ? 0.3 : 0) * bgmDuck,
              1.8,
            );
            updateTrack(
              bgmPart3,
              (actNum === 9 ? 0.32 : 0) * bgmDuck,
              1.6,
            );
            updateTrack(
              bgmPart4,
              (actNum === 10 && !bgmPart4Failed ? 0.38 : 0) * bgmDuck,
              actNum === 10 ? 7.5 : 2.2,
            );
          } else {
            updateTrack(bgmPart1, 0, 2.0);
            updateTrack(bgmPart2, 0, 2.0);
            updateTrack(bgmPart3, 0, 2.0);
            updateTrack(bgmPart4, 0, 2.0);
          }

          // 4. Adaptive 10-Act Leitmotif BGM (fallback & musik perayaan ceria Babak 10)
          if (this.lastBgmAct !== actNum) {
            this.lastBgmAct = actNum;
            this.bgmTimer = 0.25;
            this.bgmStep = 0;
          }
          if (
            ((!this.hasExternalBgm || this.bgmFailed) && !useLayeredBgm) ||
            useAct10CheerfulSynth
          ) {
            this.bgmTimer -= dt;
            if (this.bgmTimer <= 0 && !this.muted) {
              const act8Sunrise = actNum === 8 && act8Cutscene >= 26.9;
              const ACT_BGM = {
                1: {
                  tempo: 2.75,
                  arpMs: 420,
                  padGain: 0.042,
                  noteGain: 0.028,
                  octave: 1,
                  pulse: false,
                  chords: [
                    [220.0, 261.63, 329.63, 392.0], // Am7
                    [174.61, 220.0, 261.63, 329.63], // Fmaj7
                    [146.83, 220.0, 261.63, 329.63], // Dm9
                    [164.81, 196.0, 246.94, 293.66], // Em7
                  ],
                  motif: [659.25, 523.25, 587.33, 659.25], // E5 C5 D5 E5
                },
                2: {
                  tempo: 2.45,
                  arpMs: 360,
                  padGain: 0.045,
                  noteGain: 0.032,
                  octave: 1,
                  pulse: false,
                  chords: [
                    [174.61, 220.0, 261.63, 329.63], // Fmaj7
                    [196.0, 246.94, 293.66, 329.63], // G6
                    [164.81, 196.0, 246.94, 329.63], // Em7
                    [220.0, 261.63, 329.63, 392.0], // Am7
                  ],
                  motif: [523.25, 659.25, 783.99, 659.25], // C5 E5 G5 E5
                },
                3: {
                  tempo: 2.35,
                  arpMs: 340,
                  padGain: 0.042,
                  noteGain: 0.026,
                  octave: 2,
                  pulse: false,
                  chords: [
                    [261.63, 329.63, 392.0, 493.88], // Cmaj7
                    [220.0, 261.63, 329.63, 392.0], // Am7
                    [174.61, 220.0, 261.63, 329.63], // Fmaj7
                    [196.0, 246.94, 293.66, 392.0], // G
                  ],
                  motif: [783.99, 659.25, 587.33, 523.25], // G5 E5 D5 C5
                },
                4: {
                  tempo: 1.5,
                  arpMs: 220,
                  padGain: 0.055,
                  noteGain: 0.034,
                  octave: 1,
                  pulse: true,
                  chords: [
                    [220.0, 261.63, 329.63, 493.88], // Am9
                    [146.83, 174.61, 220.0, 329.63], // Dm9
                    [174.61, 220.0, 261.63, 329.63], // Fmaj7
                    [164.81, 196.0, 246.94, 329.63], // Em7
                  ],
                  motif: [659.25, 587.33, 523.25, 493.88], // E5 D5 C5 B4
                },
                5: {
                  tempo: 2.45,
                  arpMs: 380,
                  padGain: 0.044,
                  noteGain: 0.028,
                  octave: 1,
                  pulse: false,
                  chords: [
                    [261.63, 329.63, 392.0, 493.88], // Cmaj7
                    [174.61, 220.0, 261.63, 329.63], // Fmaj7
                    [220.0, 261.63, 329.63, 493.88], // Am9
                    [196.0, 261.63, 293.66, 392.0], // Gsus4
                  ],
                  motif: [523.25, 587.33, 659.25, 783.99], // C5 D5 E5 G5
                },
                6: {
                  tempo: 2.05,
                  arpMs: 290,
                  padGain: 0.044,
                  noteGain: 0.032,
                  octave: 1,
                  pulse: false,
                  chords: [
                    [261.63, 329.63, 392.0, 523.25], // C
                    [196.0, 246.94, 293.66, 392.0], // G
                    [220.0, 261.63, 329.63, 392.0], // Am7
                    [174.61, 220.0, 261.63, 329.63], // Fmaj7
                  ],
                  motif: [659.25, 783.99, 880.0, 783.99], // E5 G5 A5 G5
                },
                7: {
                  tempo: 2.35,
                  arpMs: 350,
                  padGain: 0.042,
                  noteGain: 0.028,
                  octave: 1,
                  pulse: false,
                  chords: [
                    [174.61, 220.0, 261.63, 329.63], // Fmaj7
                    [261.63, 329.63, 392.0, 493.88], // Cmaj7
                    [146.83, 220.0, 261.63, 329.63], // Dm9
                    [196.0, 261.63, 293.66, 392.0], // Gsus4
                  ],
                  motif: [587.33, 659.25, 523.25, 587.33], // D5 E5 C5 D5
                },
                8: act8Sunrise
                  ? {
                      tempo: 2.2,
                      arpMs: 320,
                      padGain: 0.052,
                      noteGain: 0.034,
                      octave: 1.5,
                      pulse: false,
                      chords: [
                        [261.63, 329.63, 392.0, 587.33], // Cmaj9
                        [174.61, 220.0, 261.63, 392.0], // Fmaj9
                        [196.0, 246.94, 293.66, 440.0], // G6
                        [261.63, 329.63, 392.0, 523.25], // C
                      ],
                      motif: [659.25, 783.99, 1046.5, 783.99], // E5 G5 C6 G5
                    }
                  : {
                      tempo: 1.95,
                      arpMs: 280,
                      padGain: 0.046,
                      noteGain: 0.032,
                      octave: 1,
                      pulse: false,
                      chords: [
                        [220.0, 261.63, 329.63, 392.0], // Am7
                        [174.61, 220.0, 261.63, 329.63], // Fmaj7
                        [261.63, 329.63, 392.0, 493.88], // Cmaj7
                        [196.0, 246.94, 293.66, 392.0], // G
                      ],
                      motif: [523.25, 659.25, 587.33, 783.99], // C5 E5 D5 G5
                    },
                9: {
                  tempo: 1.55,
                  arpMs: 210,
                  padGain: 0.048,
                  noteGain: 0.034,
                  octave: 1.5,
                  pulse: true,
                  chords: [
                    [174.61, 220.0, 261.63, 392.0], // Fmaj9
                    [196.0, 246.94, 293.66, 440.0], // G6
                    [220.0, 261.63, 329.63, 493.88], // Am9
                    [196.0, 261.63, 293.66, 440.0], // Gsus4
                  ],
                  motif: [659.25, 783.99, 880.0, 1046.5], // E5 G5 A5 C6
                },
                10: {
                  tempo: 1.45,
                  arpMs: 145,
                  padGain: 0.05 * bgmDuck,
                  noteGain: 0.042 * bgmDuck,
                  octave: 2,
                  pulse: true,
                  chords: [
                    [261.63, 329.63, 392.0, 523.25], // C mayor ceria
                    [196.0, 246.94, 293.66, 392.0], // G mayor
                    [220.0, 261.63, 329.63, 392.0], // Am7
                    [174.61, 220.0, 261.63, 392.0], // Fmaj9
                  ],
                  motif: [523.25, 659.25, 783.99, 1046.5], // C5 E5 G5 C6 naik ceria
                },
              };

              const cfg = ACT_BGM[actNum] || ACT_BGM[1];
              this.bgmTimer = cfg.tempo;
              const stepIdx = this.bgmStep % cfg.chords.length;
              const chord = cfg.chords[stepIdx];
              const motifNote = cfg.motif[stepIdx];
              this.bgmStep++;

              // Pad bass + fifth lembut sebagai fondasi harmoni
              this.playTone(chord[0] * 0.5, {
                type: "sine",
                gain: cfg.padGain,
                attack: 0.55,
                decay: cfg.tempo * 1.1,
              });
              this.playTone(chord[2] * 0.5, {
                type: "triangle",
                gain: cfg.padGain * 0.52,
                attack: 0.65,
                decay: cfg.tempo,
              });

              // Denyut ritmis halus untuk babak dinamis (Babak 4 & 9)
              if (cfg.pulse) {
                setTimeout(() => {
                  if (
                    !this.muted &&
                    this.ready &&
                    !this.bgSuspended &&
                    !document.hidden &&
                    !isPortraitLocked &&
                    act === actNum
                  ) {
                    this.playTone(chord[0] * 0.5, {
                      type: "sine",
                      gain: cfg.padGain * 0.65,
                      attack: 0.04,
                      decay: 0.7,
                    });
                  }
                }, cfg.tempo * 500);
              }

              // Arpeggio felt-piano / celesta
              chord.forEach((note, idx) => {
                setTimeout(() => {
                  if (
                    !this.muted &&
                    this.ready &&
                    !this.bgSuspended &&
                    !document.hidden &&
                    !isPortraitLocked &&
                    act === actNum
                  ) {
                    this.playTone(note * (idx === 3 ? cfg.octave : 1), {
                      type: actNum === 3 ? "sine" : "triangle",
                      gain: cfg.noteGain,
                      attack: 0.03,
                      decay: 1.85,
                    });
                  }
                }, idx * cfg.arpMs);
              });

              // Nada melodi leitmotif utama di puncak bar agar seluruh babak terasa menyambung
              setTimeout(() => {
                if (
                  !this.muted &&
                  this.ready &&
                  !this.bgSuspended &&
                  !document.hidden &&
                  !isPortraitLocked
                ) {
                  this.playTone(motifNote, {
                    type: actNum >= 9 || actNum === 3 ? "sine" : "triangle",
                    gain: cfg.noteGain * 0.9,
                    attack: 0.06,
                    decay: 2.1,
                  });
                }
              }, cfg.arpMs * 2.2);
            }
          }
        },
      };

      bgmAudio.addEventListener("canplaythrough", () => {
        SFX.hasExternalBgm = true;
        if (
          SFX.ready &&
          !SFX.muted &&
          !SFX.bgSuspended &&
          !document.hidden &&
          !isPortraitLocked &&
          bgmAudio.paused
        ) {
          bgmAudio.volume = 0.36;
          bgmAudio.play().catch(() => {});
        }
      });
      bgmAudio.addEventListener("error", () => {
        SFX.bgmFailed = true;
      });
      audioBtn.addEventListener("click", () => SFX.toggleMute());

      let w, h, cx, cy, dpr;
      let maskCanvas, maskCtx, colorCanvas, colorCtx;

      function updateOrientationLock() {
        const wasLocked = isPortraitLocked;
        isPortraitLocked = window.innerHeight > window.innerWidth;
        if (landscapeLock) {
          landscapeLock.classList.toggle("active", isPortraitLocked);
        }
        if (isPortraitLocked) {
          input.isDown = false;
          SFX.suspendForBackground();
        } else if (wasLocked && !document.hidden) {
          lastTime = performance.now();
          if (actTime < 0.05 && typeof setupAct === "function") {
            setupAct(act);
          }
          SFX.resumeFromBackground();
        }
      }

      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          input.isDown = false;
          SFX.suspendForBackground();
        } else {
          lastTime = performance.now();
          if (!isPortraitLocked) SFX.resumeFromBackground();
        }
      });
      window.addEventListener("blur", () => {
        input.isDown = false;
        SFX.suspendForBackground();
      });
      window.addEventListener("focus", () => {
        lastTime = performance.now();
        if (!document.hidden && !isPortraitLocked) SFX.resumeFromBackground();
      });
      window.addEventListener("pagehide", () => {
        input.isDown = false;
        SFX.suspendForBackground();
      });
      window.addEventListener("pageshow", () => {
        lastTime = performance.now();
        updateOrientationLock();
        if (!document.hidden && !isPortraitLocked) SFX.resumeFromBackground();
      });
      window.addEventListener("orientationchange", () => {
        setTimeout(resize, 120);
      });

      function resize() {
        w = window.innerWidth;
        h = window.innerHeight;
        cx = w / 2;
        cy = h / 2;
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        setupMaskCanvas();
        updateOrientationLock();
      }
      window.addEventListener("resize", resize);

      function setupMaskCanvas() {
        if (!maskCanvas) {
          maskCanvas = document.createElement("canvas");
          colorCanvas = document.createElement("canvas");
        }
        maskCanvas.width = w;
        maskCanvas.height = h;
        maskCtx = maskCanvas.getContext("2d");
        maskCtx.clearRect(0, 0, w, h);
        colorCanvas.width = w;
        colorCanvas.height = h;
        colorCtx = colorCanvas.getContext("2d");
      }

      const input = {
        x: 0,
        y: 0,
        px: 0,
        py: 0,
        vx: 0,
        vy: 0,
        lastMoveTime: 0,
        isDown: false,
        justReleased: false,
        swipeUp: false,
        swipeUpVx: 0,
        swipeUpVy: 0,
        swipeUpX: 0,
        swipeUpY: 0,
        distTraveled: 0,
        vortexForce: 0,
        hasInteracted: false,
        auraRadius: 0,
        clicks: [],
        taps: [],
      };
      let touchStartX = 0,
        touchStartY = 0;

      function getEventPos(e) {
        if (e.touches && e.touches.length > 0)
          return { x: e.touches[0].clientX, y: e.touches[0].clientY };
        return { x: e.clientX, y: e.clientY };
      }
      window.addEventListener("pointerdown", (e) => {
        if (
          e.target.closest(
            "#review-bar, #save-photo-btn, #close-photo-btn, #audio-btn",
          )
        )
          return;
        SFX.init();
        const p = getEventPos(e);
        input.x = input.px = p.x;
        input.y = input.py = p.y;
        input.vx = 0;
        input.vy = 0;
        input.lastMoveTime = performance.now();
        input.isDown = true;
        input.hasInteracted = true;
        touchStartX = p.x;
        touchStartY = p.y;
        input.clicks.push({ x: p.x, y: p.y });
      });
      window.addEventListener("pointermove", (e) => {
        if (
          e.target.closest(
            "#review-bar, #save-photo-btn, #close-photo-btn, #audio-btn",
          ) &&
          !input.isDown
        )
          return;
        const p = getEventPos(e);
        const now = performance.now();
        input.px = input.x;
        input.py = input.y;
        input.x = p.x;
        input.y = p.y;
        if (act === 2) input.hasInteracted = true;
        if (input.isDown) {
          const moveDt = Math.max(0.008, (now - input.lastMoveTime) / 1000);
          input.vx = lerp(input.vx, (input.x - input.px) / moveDt, 0.5);
          input.vy = lerp(input.vy, (input.y - input.py) / moveDt, 0.5);
          input.lastMoveTime = now;
          input.hasInteracted = true;
          input.distTraveled += Math.hypot(
            input.x - input.px,
            input.y - input.py,
          );
          const vcx = cx,
            vcy = act === 9 ? h * 0.58 : cy;
          const dx1 = input.px - vcx,
            dy1 = input.py - vcy,
            dx2 = input.x - vcx,
            dy2 = input.y - vcy;
          if (Math.hypot(dx1, dy1) > 12 && Math.hypot(dx2, dy2) > 12) {
            let dTheta = Math.atan2(dy2, dx2) - Math.atan2(dy1, dx1);
            if (dTheta > Math.PI) dTheta -= Math.PI * 2;
            if (dTheta < -Math.PI) dTheta += Math.PI * 2;
            input.vortexForce += dTheta;
          }
        }
      });
      window.addEventListener("pointerup", (e) => {
        const p =
          e.changedTouches && e.changedTouches.length > 0
            ? { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY }
            : { x: e.clientX, y: e.clientY };
        const freshFlick = performance.now() - input.lastMoveTime < 140;
        const fvx = freshFlick ? input.vx : 0;
        const fvy = freshFlick ? input.vy : 0;
        if (input.isDown) {
          if (touchStartY - p.y > 45 || fvy < -280) {
            input.swipeUp = true;
            input.swipeUpVx = fvx;
            input.swipeUpVy = fvy;
            input.swipeUpX = p.x;
            input.swipeUpY = p.y;
          } else if (Math.hypot(p.x - touchStartX, p.y - touchStartY) < 18) {
            input.taps.push({ x: p.x, y: p.y });
          }
        }
        input.isDown = false;
        input.justReleased = true;
      });

      function lerp(a, b, t) {
        return a + (b - a) * t;
      }
      function lerpColor(c1, c2, t) {
        return {
          r: lerp(c1.r, c2.r, t),
          g: lerp(c1.g, c2.g, t),
          b: lerp(c1.b, c2.b, t),
        };
      }
      function rand(min, max) {
        return Math.random() * (max - min) + min;
      }

      let act = 1,
        maxUnlockedAct = 1,
        actTime = 0,
        totalTime = 0,
        isTransitioning = false,
        transProg = 0,
        transDuration = 2.4;

      const DATA = {
        1: {
          h: "[ TAHAN LAYAR UNTUK MELANGKAH MAJU ]",
          s: [
            "Ada yang pernah membayangkan jalannya sendiri dengan warna-warna kesukaan, lalu mendapati langkahnya dibawa ke arah yang berbeda.",
            "Meski begitu, ada seseorang yang tetap memilih untuk melangkah, satu demi satu, meski belum ada yang tahu ke mana jalan itu kelak akan bermuara.",
          ],
        },
        2: {
          h: "[ SERET KERTAS KE LENTERA ]",
          s: [
            "Tempat baru, wajah baru, ilmu baru yang harus dipelajari dari awal. Semuanya butuh waktu untuk dikenali, dan waktu itu tidak selalu singkat.",
            "Keakraban jarang datang sekaligus. Ia tumbuh pelan, dari sapaan kecil, dari hari ke hari yang dijalani bersama.",
          ],
        },
        3: {
          h: "[ TEKAN TITIK BERCAHAYA & TARIK GARIS ]",
          s: [
            "Lama-lama, langkahnya menemukan irama. Tangan yang dulu akrab dengan warna kini belajar bahasa yang lain, pelan-pelan, sampai akhirnya fasih.",
            "Hari-hari berganti, musim pun berganti, dan tempat yang dulu terasa asing itu perlahan ikut menjadi bagian dari ceritanya.",
          ],
        },
        4: {
          h: "[ TAHAN LAYAR UNTUK MELAJU & KETUK PESAWAT SAAT RUSAK ]",
          s: [
            "Di tengah jalan, cuaca tidak selalu bisa ditebak. Ada hari yang teduh dan tenang, ada pula hari yang datang bersama badai.",
            "Ia terus melaju, sesekali melambat untuk mengatur napas, meski angin tidak selalu bertiup searah.",
          ],
        },
        5: {
          h: "[ ARAHKAN PESAWAT MENGAMBIL PARTIKEL CAHAYA ]",
          s: [
            "Perjalanan ini mempertemukannya dengan banyak orang, dengan cerita dan isi kepala yang berbeda-beda.",
            "Di antara mereka, barangkali ia menemukan warna-warna baru yang tidak pernah ada di atas kanvas mana pun.",
          ],
        },
        6: {
          h: "[ USAP TANAH ]",
          s: [
            "Ada hal-hal yang tidak tercatat di lembar nilai, tidak pula tertulis di halaman mana pun.",
            "Hal-hal itu tumbuh diam-diam, seperti benih di dalam tanah yang gelap, menunggu waktunya sendiri untuk muncul ke permukaan.",
          ],
        },
        7: {
          h: "[ TANGKIS PARTIKEL JAHAT • BIARKAN PARTIKEL CAHAYA KE BUNGA ]",
          s: [
            "Setiap bunga mekar pada musimnya masing-masing, bahkan yang tumbuh di taman yang tidak ia pilih sendiri.",
            "Dan di musim ini, di antara angin yang datang dan pergi, ada satu yang tetap mekar dengan caranya sendiri. Barangkali kamu mengenalnya dengan baik.",
          ],
        },
        8: {
          h: "[ TARIK KETAPEL & TEMBAKKAN KE LENTERA ]",
          s: [
            "Jalan yang dulu bukan pilihan pertama itu akhirnya sampai di ujungnya, setelah sekian banyak tikungan dan tanjakan yang ia lewati.",
            "Apa yang dulu terasa begitu jauh dan nyaris mustahil, kini sudah ia tinggalkan di belakang.",
          ],
        },
        9: {
          h: "[ BUAT PUTARAN LEBAR LALU PERKECIL KE TENGAH ]",
          s: [
            "Hari ini tidak ada lagi yang perlu ia kejar, tidak ada lagi tenggat yang menunggunya di ujung malam.",
            "Barangkali warna-warna yang dulu ia simpan masih ada di sana. Kini waktunya berhenti sejenak, menarik napas panjang, dan merayakan semua yang telah ia lalui.",
          ],
        },
        10: {
          h: "[ KLIK LAYAR UNTUK MELEMPAR TOGA ]",
          s: [
            "Selamat atas kelulusanmu. Hari ini sepenuhnya milikmu, jadi nikmati setiap detiknya dan abadikan semua momennya.",
            "Rayakan bersama orang-orang yang datang untukmu, tertawalah sepuasnya, lalu simpan seluruh petualangan itu baik-baik, seperti lukisan yang akan selalu hangat untuk dikenang.",
          ],
        },
      };

      const STORY_BEATS = {
        1: {
          chapter: "BABAK I",
          delayMs: 1100,
          lines: [
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Ada yang pernah membayangkan jalannya sendiri dengan warna-warna kesukaan,",
                },
                {
                  t: 5.05,
                  text: "lalu mendapati langkahnya dibawa ke arah yang berbeda.",
                },
              ],
            },
            {
              chunks: [
                { t: 0.02, text: "Meski begitu," },
                {
                  t: 2.22,
                  text: "ada seseorang yang tetap memilih untuk melangkah, satu demi satu,",
                },
                {
                  t: 5.35,
                  text: "meski belum ada yang tahu ke mana jalan itu kelak akan bermuara.",
                  accent: true,
                },
              ],
            },
          ],
        },
        2: {
          chapter: "BABAK II",
          delayMs: 900,
          lines: [
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Tempat baru, wajah baru, ilmu baru yang harus dipelajari dari awal.",
                },
                {
                  t: 5.95,
                  text: "Semuanya butuh waktu untuk dikenali, dan waktu itu tidak selalu singkat.",
                },
              ],
            },
            {
              chunks: [
                { t: 0.02, text: "Keakraban jarang datang sekaligus." },
                {
                  t: 2.3,
                  text: "Ia tumbuh pelan, dari sapaan kecil, dari hari ke hari yang dijalani bersama.",
                  accent: true,
                },
              ],
            },
          ],
        },
        3: {
          chapter: "BABAK III",
          delayMs: 900,
          lines: [
            {
              chunks: [
                { t: 0.02, text: "Lama-lama, langkahnya menemukan irama." },
                {
                  t: 3.92,
                  text: "Tangan yang dulu akrab dengan warna kini belajar bahasa yang lain,",
                },
                {
                  t: 6.98,
                  text: "pelan-pelan, sampai akhirnya fasih.",
                  accent: true,
                },
              ],
            },
            {
              chunks: [
                { t: 0.02, text: "Hari-hari berganti, musim pun berganti," },
                {
                  t: 2.72,
                  text: "dan tempat yang dulu terasa asing itu perlahan ikut menjadi bagian dari ceritanya.",
                },
              ],
            },
          ],
        },
        4: {
          chapter: "BABAK IV",
          delayMs: 900,
          lines: [
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Di tengah jalan, cuaca tidak selalu bisa ditebak.",
                },
                { t: 4.22, text: "Ada hari yang teduh dan tenang," },
                {
                  t: 7.2,
                  text: "ada pula hari yang datang bersama badai.",
                  accent: true,
                },
              ],
            },
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Ia terus melaju, sesekali melambat untuk mengatur napas,",
                },
                {
                  t: 5.1,
                  text: "meski angin tidak selalu bertiup searah.",
                  accent: true,
                },
              ],
            },
          ],
        },
        5: {
          chapter: "BABAK V",
          delayMs: 900,
          lines: [
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Perjalanan ini mempertemukannya dengan banyak orang,",
                },
                {
                  t: 2.6,
                  text: "dengan cerita dan isi kepala yang berbeda-beda.",
                },
              ],
            },
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Di antara mereka, barangkali ia menemukan warna-warna baru",
                },
                {
                  t: 3.68,
                  text: "yang tidak pernah ada di atas kanvas mana pun.",
                  accent: true,
                },
              ],
            },
          ],
        },
        6: {
          chapter: "BABAK VI",
          delayMs: 950,
          lines: [
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Ada hal-hal yang tidak tercatat di lembar nilai,",
                },
                {
                  t: 2.56,
                  text: "tidak pula tertulis di halaman mana pun.",
                },
              ],
            },
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Hal-hal itu tumbuh diam-diam, seperti benih di dalam tanah yang gelap,",
                },
                {
                  t: 4.22,
                  text: "menunggu waktunya sendiri untuk muncul ke permukaan.",
                  accent: true,
                },
              ],
            },
          ],
        },
        7: {
          chapter: "BABAK VII",
          delayMs: 950,
          lines: [
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Setiap bunga mekar pada musimnya masing-masing,",
                },
                {
                  t: 2.56,
                  text: "bahkan yang tumbuh di taman yang tidak ia pilih sendiri.",
                },
              ],
            },
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Dan di musim ini, di antara angin yang datang dan pergi, ada satu yang tetap mekar dengan caranya sendiri.",
                },
                {
                  t: 6.98,
                  text: "Barangkali kamu mengenalnya dengan baik.",
                  accent: true,
                  block: true,
                },
              ],
              extraHold: 0.8,
            },
          ],
        },
        8: {
          chapter: "BABAK VIII",
          delayMs: 950,
          lines: [
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Jalan yang dulu bukan pilihan pertama itu akhirnya sampai di ujungnya,",
                },
                {
                  t: 4.02,
                  text: "setelah sekian banyak tikungan dan tanjakan yang ia lewati.",
                },
              ],
            },
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Apa yang dulu terasa begitu jauh dan nyaris mustahil,",
                },
                {
                  t: 3.04,
                  text: "kini sudah ia tinggalkan di belakang.",
                  accent: true,
                },
              ],
            },
          ],
        },
        9: {
          chapter: "BABAK IX",
          delayMs: 950,
          lines: [
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Hari ini tidak ada lagi yang perlu ia kejar,",
                },
                {
                  t: 3.68,
                  text: "tidak ada lagi tenggat yang menunggunya di ujung malam.",
                },
              ],
            },
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Barangkali warna-warna yang dulu ia simpan masih ada di sana.",
                },
                {
                  t: 5.66,
                  text: "Kini waktunya berhenti sejenak, menarik napas panjang, dan merayakan semua yang telah ia lalui.",
                  accent: true,
                  block: true,
                },
              ],
            },
          ],
        },
        10: {
          chapter: "BABAK X",
          delayMs: 1000,
          lines: [
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Selamat atas kelulusanmu.",
                  accent: true,
                },
                {
                  t: 2.76,
                  text: "Hari ini sepenuhnya milikmu, jadi nikmati setiap detiknya dan abadikan semua momennya.",
                  block: true,
                },
              ],
            },
            {
              chunks: [
                {
                  t: 0.02,
                  text: "Rayakan bersama orang-orang yang datang untukmu, tertawalah sepuasnya,",
                },
                {
                  t: 3.92,
                  text: "lalu simpan seluruh petualangan itu baik-baik, seperti lukisan yang akan selalu hangat untuk dikenang.",
                  accent: true,
                },
              ],
            },
          ],
        },
      };

      let curLineIdx = 0,
        lineTimer = 0,
        linePhase = "idle",
        actTextFinished = false,
        narrativeTimer = null,
        chapterTimer = null,
        transitionTimer = null,
        curChunkEls = [],
        storyAudio = null,
        storyAudioEndedAt = null,
        storyAudioFailed = false,
        storyPendingPlay = null,
        storyPreloadCache = {},
        storyRawCache = {},
        storyBufferCache = {},
        storyBufSrc = null,
        storyBufGain = null,
        storyBufDur = 0,
        storyBufStartedAt = 0,
        storyBufOffset = 0,
        storyBufPaused = false,
        storyBufEnded = false,
        storyUnlockDone = false;

      const storyFallbackEl = new Audio();
      storyFallbackEl.preload = "auto";

      function getStoryAudioIdx(actNum, lineIdx) {
        return (actNum - 1) * 2 + lineIdx + 1;
      }

      function decodeStoryBuffer(idx) {
        if (storyBufferCache[idx] || !SFX.ctx || !storyRawCache[idx]) return;
        const copy = storyRawCache[idx].slice(0);
        SFX.ctx
          .decodeAudioData(copy)
          .then((decoded) => {
            storyBufferCache[idx] = decoded;
          })
          .catch(() => {});
      }

      function preloadStoryAudio(idx) {
        if (idx < 1 || idx > 20) return;
        if (!storyRawCache[idx] && storyRawCache[idx] !== "pending") {
          storyRawCache[idx] = "pending";
          fetch(`assets/audio/storytelling/${idx}.mp3`)
            .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
            .then((ab) => {
              storyRawCache[idx] = ab;
              decodeStoryBuffer(idx);
            })
            .catch(() => {
              storyRawCache[idx] = null;
            });
        } else if (storyRawCache[idx] instanceof ArrayBuffer) {
          decodeStoryBuffer(idx);
        }
        if (!storyPreloadCache[idx]) {
          const a = new Audio(`assets/audio/storytelling/${idx}.mp3`);
          a.preload = "none";
          storyPreloadCache[idx] = a;
        }
      }

      function unlockAndRetryStoryAudio() {
        if (!storyUnlockDone) {
          storyUnlockDone = true;
          try {
            const p = storyFallbackEl.play();
            if (p && p.then) {
              p.then(() => {
                storyFallbackEl.pause();
              }).catch(() => {});
            }
          } catch (_) {}
        }
        for (let k = 1; k <= 20; k++) {
          if (storyRawCache[k] instanceof ArrayBuffer && !storyBufferCache[k]) {
            decodeStoryBuffer(k);
          }
        }
        if (
          storyPendingPlay &&
          linePhase === "showing" &&
          !isStoryAudioActive() &&
          !SFX.muted &&
          !SFX.bgSuspended &&
          !document.hidden &&
          !isPortraitLocked
        ) {
          const { actNum, lineIdx } = storyPendingPlay;
          storyPendingPlay = null;
          playStoryAudio(actNum, lineIdx);
        }
      }

      function stopStoryAudio() {
        if (storyBufSrc) {
          try {
            storyBufSrc.onended = null;
            storyBufSrc.stop(0);
            storyBufSrc.disconnect();
          } catch (_) {}
          storyBufSrc = null;
        }
        storyBufDur = 0;
        storyBufStartedAt = 0;
        storyBufOffset = 0;
        storyBufPaused = false;
        storyBufEnded = false;
        if (storyAudio) {
          try {
            storyAudio.pause();
            storyAudio.currentTime = 0;
            storyAudio.onended = null;
            storyAudio.onerror = null;
          } catch (_) {}
          storyAudio = null;
        }
        storyAudioEndedAt = null;
        storyAudioFailed = false;
        storyPendingPlay = null;
      }

      function pauseStoryAudio() {
        if (storyBufSrc && !storyBufPaused && !storyBufEnded && SFX.ctx) {
          storyBufOffset += Math.max(0, SFX.ctx.currentTime - storyBufStartedAt);
          storyBufPaused = true;
          try {
            storyBufSrc.onended = null;
            storyBufSrc.stop(0);
            storyBufSrc.disconnect();
          } catch (_) {}
          storyBufSrc = null;
        }
        if (storyAudio && !storyAudio.paused) {
          try {
            storyAudio.pause();
          } catch (_) {}
        }
      }

      function startStoryBufferPlayback(buf, offset = 0) {
        if (!SFX.ctx || !SFX.master) return false;
        if (!storyBufGain) {
          storyBufGain = SFX.ctx.createGain();
          storyBufGain.gain.value = 1.0;
          storyBufGain.connect(SFX.master);
        }
        const src = SFX.ctx.createBufferSource();
        src.buffer = buf;
        src.connect(storyBufGain);
        storyBufSrc = src;
        storyBufDur = buf.duration || 0;
        storyBufOffset = offset;
        storyBufStartedAt = SFX.ctx.currentTime;
        storyBufPaused = false;
        storyBufEnded = false;
        src.onended = () => {
          if (storyBufSrc === src && !storyBufPaused) {
            storyBufEnded = true;
            if (storyAudioEndedAt === null) {
              storyAudioEndedAt = lineTimer;
            }
          }
        };
        try {
          src.start(0, Math.min(offset, Math.max(0, storyBufDur - 0.02)));
          return true;
        } catch (_) {
          storyBufSrc = null;
          return false;
        }
      }

      function resumeStoryAudio() {
        if (
          SFX.muted ||
          SFX.bgSuspended ||
          document.hidden ||
          isPortraitLocked ||
          linePhase !== "showing"
        )
          return;
        if (storyPendingPlay && !storyBufSrc && !storyAudio) {
          const { actNum, lineIdx } = storyPendingPlay;
          storyPendingPlay = null;
          playStoryAudio(actNum, lineIdx);
          return;
        }
        const idx = getStoryAudioIdx(act, curLineIdx);
        if (storyBufPaused && !storyBufEnded && storyBufferCache[idx]) {
          startStoryBufferPlayback(storyBufferCache[idx], storyBufOffset);
          return;
        }
        if (storyAudio && storyAudio.paused && !storyAudio.ended) {
          storyAudio.volume = 0.96;
          storyAudio.play().catch(() => {});
        }
      }

      function playStoryAudio(actNum, lineIdx) {
        stopStoryAudio();
        const idx = getStoryAudioIdx(actNum, lineIdx);
        if (idx < 1 || idx > 20) return;
        preloadStoryAudio(idx);
        preloadStoryAudio(idx + 1);
        preloadStoryAudio(idx + 2);

        if (
          SFX.muted ||
          SFX.bgSuspended ||
          document.hidden ||
          isPortraitLocked ||
          !SFX.ready
        ) {
          storyPendingPlay = { actNum, lineIdx };
          return;
        }

        if (storyBufferCache[idx] && SFX.ctx && SFX.ctx.state === "running") {
          if (startStoryBufferPlayback(storyBufferCache[idx], 0)) {
            return;
          }
        }

        const a = storyFallbackEl;
        a.src = `assets/audio/storytelling/${idx}.mp3`;
        a.currentTime = 0;
        a.volume = 0.98;
        storyAudio = a;
        storyAudioEndedAt = null;
        storyAudioFailed = false;
        a.onended = () => {
          if (storyAudio === a && storyAudioEndedAt === null) {
            storyAudioEndedAt = lineTimer;
          }
        };
        a.onerror = () => {
          if (storyAudio === a) storyAudioFailed = true;
        };
        a.play().catch(() => {
          storyAudioFailed = true;
          storyPendingPlay = { actNum, lineIdx };
        });
      }

      function getStoryPlaybackInfo() {
        if (storyBufSrc || storyBufPaused || storyBufEnded) {
          const ct = storyBufEnded
            ? storyBufDur
            : storyBufPaused
              ? storyBufOffset
              : SFX.ctx
                ? storyBufOffset + Math.max(0, SFX.ctx.currentTime - storyBufStartedAt)
                : lineTimer;
          return {
            hasVoice: !SFX.muted,
            active: !SFX.muted && !storyBufPaused && !storyBufEnded,
            ended: storyBufEnded,
            currentTime: ct,
            duration: storyBufDur,
          };
        }
        if (storyAudio && !storyAudioFailed && !SFX.muted) {
          return {
            hasVoice: true,
            active: !storyAudio.paused && !storyAudio.ended,
            ended: storyAudio.ended,
            currentTime: storyAudio.currentTime || 0,
            duration: storyAudio.duration || 0,
          };
        }
        return {
          hasVoice: false,
          active: false,
          ended: false,
          currentTime: 0,
          duration: 0,
        };
      }

      function isStoryAudioActive() {
        return getStoryPlaybackInfo().active;
      }

      function getActiveStoryLines() {
        const beat = STORY_BEATS[act];
        if (beat && beat.lines) return beat.lines;
        return ((DATA[act] && DATA[act].s) || []).map((text) => ({
          chunks: [{ t: 0.04, text }],
        }));
      }

      function renderNarrativeLine(idx) {
        const lines = getActiveStoryLines();
        const line = lines[idx];
        uiNarrative.innerHTML = "";
        curChunkEls = [];
        if (!line) return;
        line.chunks.forEach((c, i) => {
          const span = document.createElement("span");
          span.className =
            "nar-chunk" +
            (c.accent ? " nar-accent" : "") +
            (c.block ? " block" : "");
          span.textContent = (i > 0 && !c.block ? " " : "") + c.text;
          span._revealAt = c.t;
          span._shown = false;
          uiNarrative.appendChild(span);
          curChunkEls.push(span);
        });
      }

      function startNarrative() {
        clearTimeout(narrativeTimer);
        clearTimeout(chapterTimer);
        stopStoryAudio();
        curLineIdx = 0;
        lineTimer = 0;
        linePhase = "waiting";
        actTextFinished = false;
        curChunkEls = [];
        uiHint.classList.remove("visible");
        uiStatus.classList.remove("visible");
        uiChapter.style.opacity = "";
        uiChapter.classList.remove("visible");
        uiNarrative.style.opacity = "";
        uiNarrative.innerHTML = "";
        uiNarrative.classList.remove("active", "fading");

        const firstIdx = getStoryAudioIdx(act, 0);
        preloadStoryAudio(firstIdx);
        preloadStoryAudio(firstIdx + 1);

        const beat = STORY_BEATS[act];
        const delayMs = (beat && beat.delayMs) || 1000;
        uiChapter.textContent = (beat && beat.chapter) || `BABAK ${act}`;

        chapterTimer = setTimeout(
          () => {
            uiChapter.classList.add("visible");
          },
          Math.max(250, delayMs - 550),
        );

        narrativeTimer = setTimeout(() => {
          uiHint.textContent = DATA[act].h;
          renderNarrativeLine(0);
          uiHint.classList.add("visible");
          uiNarrative.classList.add("active");
          lineTimer = 0;
          linePhase = "showing";
          playStoryAudio(act, 0);
        }, delayMs);
      }

      function getLineShowEnd(line) {
        if (!line || !line.chunks || !line.chunks.length) return 6.0;
        const last = line.chunks[line.chunks.length - 1];
        const words = (last.text || "")
          .trim()
          .split(/\s+/)
          .filter(Boolean).length;
        const hold = Math.max(3.6, Math.min(6.4, 2.0 + words * 0.25));
        return last.t + hold + (line.extraHold || 0);
      }

      function updateBgmDucking(dt) {
        if (
          !SFX.hasExternalBgm ||
          SFX.bgmFailed ||
          SFX.muted ||
          bgmAudio.paused
        )
          return;
        const targetVol = isStoryAudioActive() ? 0.13 : 0.36;
        const speed = isStoryAudioActive() ? 4.5 : 1.6;
        const curVol = bgmAudio._gainNode
          ? bgmAudio._vol || 0.36
          : bgmAudio.volume;
        const nextVol = lerp(curVol, targetVol, Math.min(1, dt * speed));
        if (bgmAudio._gainNode && SFX.ctx) {
          bgmAudio._vol = nextVol;
          bgmAudio.volume = 1;
          bgmAudio._gainNode.gain.setTargetAtTime(
            nextVol,
            SFX.ctx.currentTime,
            0.04,
          );
        } else {
          bgmAudio.volume = nextVol;
        }
      }

      function updateNarrative(dt) {
        updateBgmDucking(dt);
        if (linePhase === "idle" || linePhase === "waiting") return;
        lineTimer += dt;
        const lines = getActiveStoryLines();
        const curLine = lines[curLineIdx];
        if (!curLine) return;

        if (linePhase === "showing") {
          const voiceInfo = getStoryPlaybackInfo();
          const clock = voiceInfo.active
            ? Math.max(lineTimer, voiceInfo.currentTime)
            : lineTimer;
          for (let i = 0; i < curChunkEls.length; i++) {
            const el = curChunkEls[i];
            if (!el._shown && clock >= el._revealAt) {
              el._shown = true;
              el.classList.add("shown");
            }
          }

          const fallbackEnd = getLineShowEnd(curLine);
          const hasVoice = voiceInfo.hasVoice;
          let readyToAdvance = false;
          let postVoiceRef = fallbackEnd;

          if (hasVoice) {
            if (voiceInfo.ended && storyAudioEndedAt === null) {
              storyAudioEndedAt = lineTimer;
            }
            if (storyAudioEndedAt !== null) {
              const breath = curLineIdx < lines.length - 1 ? 1.1 : 0.75;
              if (lineTimer >= storyAudioEndedAt + breath) {
                readyToAdvance = true;
                postVoiceRef = storyAudioEndedAt + breath;
              }
            } else if (
              isFinite(voiceInfo.duration) &&
              voiceInfo.duration > 0 &&
              lineTimer >= voiceInfo.duration + 2.0
            ) {
              readyToAdvance = true;
              postVoiceRef = voiceInfo.duration + 2.0;
            }
          } else if (lineTimer >= fallbackEnd) {
            readyToAdvance = true;
          }

          if (readyToAdvance) {
            if (curLineIdx < lines.length - 1) {
              stopStoryAudio();
              linePhase = "fading";
              lineTimer = 0;
              uiNarrative.classList.remove("active");
              uiNarrative.classList.add("fading");
            } else {
              actTextFinished = true;
              if (act >= 7 && lineTimer >= postVoiceRef + 2.5) {
                uiNarrative.style.opacity = "0.78";
                uiChapter.style.opacity = "0.55";
              }
            }
          }
        } else if (linePhase === "fading" && lineTimer >= 1.8) {
          curLineIdx++;
          linePhase = "showing";
          lineTimer = 0;
          renderNarrativeLine(curLineIdx);
          uiNarrative.classList.remove("fading");
          void uiNarrative.offsetWidth;
          uiNarrative.classList.add("active");
          playStoryAudio(act, curLineIdx);
        }
      }

      function setStatus(text) {
        uiStatus.textContent = text;
        if (!isTransitioning && !uiStatus.classList.contains("visible")) {
          uiStatus.classList.add("visible");
        }
      }

      function getActFade(inSpeed = 1.25, outSpeed = 1.0) {
        const enter = Math.min(1, actTime * inSpeed);
        const exit = isTransitioning
          ? Math.max(0, 1 - transProg * outSpeed)
          : 1;
        return enter * exit;
      }

      function advanceAct(delayMs = 2400) {
        if (isTransitioning || act >= 10) return;
        stopStoryAudio();
        SFX.stopOneShots();
        SFX.swellPad(0.28);
        maxUnlockedAct = Math.max(maxUnlockedAct, act + 1);
        saveUnlockedAct(maxUnlockedAct);
        if (typeof updateReviewButtons === "function") updateReviewButtons();
        isTransitioning = true;
        transProg = 0;
        transDuration = Math.max(0.4, delayMs / 1000);
        input.swipeUp = false;
        input.taps.length = 0;
        input.clicks.length = 0;
        savePhotoBtn.classList.remove("visible");
        closePhotoBtn.classList.remove("visible");
        uiNarrative.classList.remove("active");
        uiChapter.classList.remove("visible");
        uiHint.classList.remove("visible");
        uiStatus.classList.remove("visible");

        clearTimeout(transitionTimer);
        transitionTimer = setTimeout(() => {
          act++;
          actTime = 0;
          isTransitioning = false;
          transProg = 0;
          setupAct(act);
          startNarrative();
          if (typeof updateReviewButtons === "function") updateReviewButtons();
        }, delayMs);
      }

      const SKY = {
        1: {
          t: { r: 3, g: 7, b: 18 },
          m: { r: 10, g: 17, b: 36 },
          b: { r: 15, g: 23, b: 42 },
        },
        2: {
          t: { r: 0, g: 0, b: 0 },
          m: { r: 2, g: 4, b: 8 },
          b: { r: 5, g: 8, b: 15 },
        },
        3: {
          t: { r: 6, g: 10, b: 28 },
          m: { r: 16, g: 20, b: 54 },
          b: { r: 30, g: 24, b: 68 },
        },
        4: {
          t: { r: 25, g: 30, b: 50 },
          m: { r: 35, g: 40, b: 60 },
          b: { r: 45, g: 50, b: 70 },
        },
        5: {
          t: { r: 10, g: 16, b: 42 },
          m: { r: 20, g: 32, b: 70 },
          b: { r: 34, g: 48, b: 92 },
        },
        6: {
          t: { r: 16, g: 18, b: 48 },
          m: { r: 58, g: 34, b: 72 },
          b: { r: 60, g: 40, b: 50 },
        },
        7: {
          t: { r: 40, g: 30, b: 60 },
          m: { r: 90, g: 60, b: 90 },
          b: { r: 140, g: 90, b: 100 },
        },
        8: {
          t: { r: 16, g: 18, b: 48 },
          m: { r: 58, g: 34, b: 72 },
          b: { r: 60, g: 40, b: 50 },
        },
        9: {
          t: { r: 18, g: 82, b: 162 },
          m: { r: 52, g: 144, b: 218 },
          b: { r: 108, g: 188, b: 242 },
        },
        10: {
          t: { r: 8, g: 13, b: 28 },
          m: { r: 15, g: 23, b: 42 },
          b: { r: 28, g: 38, b: 64 },
        },
      };
      let curSkyTop = SKY[1].t,
        curSkyMid = SKY[1].m,
        curSkyBot = SKY[1].b;

      let mistLayers = [],
        raindrops = [],
        ripples = [],
        splashes = [],
        crumpledPapers = [],
        goldenMotes = [];
      let fireflies = [],
        starNodes = [],
        stardust = [],
        clouds = [],
        speedLines = [],
        orbs = [],
        shockwaves = [];
      let grassNodes = [],
        lanterns = [],
        embers = [],
        petals = [],
        togas = [],
        fireworks = [];
      let auraRadius = 0;

      const airplane = {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        bank: 0,
        pitch: 0,
        scale: 0,
        a: 0,
        glow: 0,
        trailL: [],
        trailR: [],
        update(dt, tx, ty, emitTrail = true) {
          const px = this.x,
            py = this.y;
          this.x = lerp(this.x, tx, dt * 2.2);
          this.y = lerp(this.y, ty, dt * 2.0);
          this.vx = (this.x - px) / Math.max(dt, 0.001);
          this.vy = (this.y - py) / Math.max(dt, 0.001);
          this.bank = lerp(
            this.bank,
            Math.max(-0.85, Math.min(0.85, this.vx / 380)),
            dt * 4.5,
          );
          this.pitch = lerp(
            this.pitch,
            Math.max(-0.35, Math.min(0.35, this.vy / 450)),
            dt * 4.0,
          );
          this.glow = 0.55 + Math.sin(totalTime * 2.5) * 0.15;

          if (emitTrail && this.a > 0.15) {
            const span = 34 * this.scale * Math.cos(this.bank * 0.45),
              rY = 14 * this.scale * Math.sin(this.bank * 0.7),
              rrY = this.y + 26 * this.scale;
            this.trailL.push({
              x: this.x - span,
              y: rrY - rY,
              a: 0.45 * this.a,
            });
            this.trailR.push({
              x: this.x + span,
              y: rrY + rY,
              a: 0.45 * this.a,
            });
            if (this.trailL.length > 36) this.trailL.shift();
            if (this.trailR.length > 36) this.trailR.shift();
            if (Math.random() < 0.5)
              stardust.push({
                x: this.x + rand(-18, 18) * this.scale,
                y: this.y + 26 * this.scale,
                vx: rand(-22, 22),
                vy: rand(115, 195),
                a: 0.78,
                s: rand(0.9, 2.1),
                tw: rand(0, Math.PI * 2),
              });
          }
          this.trailL.forEach((pt) => {
            pt.y += 95 * dt;
            pt.a *= 1 - dt * 1.8;
          });
          this.trailR.forEach((pt) => {
            pt.y += 95 * dt;
            pt.a *= 1 - dt * 1.8;
          });
        },
        draw(ctx) {
          if (this.a <= 0.01 || this.scale <= 0.01) return;
          const dR = (pts) => {
            if (pts.length < 2) return;
            for (let i = 1; i < pts.length; i++) {
              if (pts[i].a <= 0.01) continue;
              ctx.strokeStyle = `rgba(254,243,199,${pts[i].a})`;
              ctx.lineWidth = 1.6 * (i / pts.length);
              ctx.beginPath();
              ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
              ctx.lineTo(pts[i].x, pts[i].y);
              ctx.stroke();
            }
          };
          dR(this.trailL);
          dR(this.trailR);

          ctx.save();
          ctx.translate(this.x, this.y);
          const dmg =
            act === 4 && !isTransitioning
              ? Math.max(0, (100 - act4Cond) / 100)
              : 0;
          const repairBump = act === 4 ? 1 + act4RepairPulse * 0.14 : 1;
          const tiltWobble =
            dmg > 0
              ? Math.sin(totalTime * (8 + dmg * 8)) * dmg * 0.14 + dmg * 0.08
              : 0;
          ctx.rotate(this.bank * 0.38 + tiltWobble);
          ctx.scale(
            this.scale * (1 - dmg * 0.08) * repairBump,
            this.scale * (1 - Math.abs(this.pitch) * 0.25) * repairBump,
          );
          ctx.globalAlpha = this.a;
          const g = ctx.createRadialGradient(0, 6, 4, 0, 6, 75 * this.glow);
          if (act === 4 && act4HitTimer > 0.25) {
            g.addColorStop(
              0,
              `rgba(251, 113, 133, ${0.42 * (act4HitTimer / 0.85)})`,
            );
            g.addColorStop(
              0.55,
              `rgba(196, 181, 253, ${0.2 * (act4HitTimer / 0.85)})`,
            );
          } else if (dmg > 0.5) {
            g.addColorStop(0, `rgba(251, 146, 60, ${0.28 * dmg})`);
            g.addColorStop(0.55, `rgba(244, 63, 94, ${0.12 * dmg})`);
          } else {
            g.addColorStop(0, `rgba(254,240,138,${0.32 * this.glow})`);
            g.addColorStop(0.55, `rgba(253,186,116,${0.12 * this.glow})`);
          }
          g.addColorStop(1, "transparent");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 6, 75 * this.glow, 0, Math.PI * 2);
          ctx.fill();

          const ns = { x: dmg * 5, y: -44 + dmg * 5 },
            bs = this.bank * 14,
            lt = {
              x: -46 + Math.max(0, bs) + dmg * 8,
              y: 26 - this.bank * 8 + dmg * 9,
            },
            rt = {
              x: 46 + Math.min(0, bs) - dmg * 11,
              y: 26 + this.bank * 8 + dmg * 4,
            };
          const lic = { x: -11 + bs * 0.5, y: 21 + dmg * 3 },
            ric = { x: 11 + bs * 0.5, y: 21 + dmg * 2 },
            kb = { x: bs * 0.85 - dmg * 2, y: 36 + dmg * 3 };
          const ll = Math.max(0.75, Math.min(1, 0.94 - this.bank * 0.14)),
            rl = Math.max(0.72, Math.min(1, 0.86 + this.bank * 0.14));

          const lCol = lerpColor(
            { r: 255 * ll, g: 251 * ll, b: 235 * ll },
            { r: 148, g: 163, b: 184 },
            dmg * 0.62,
          );
          const rCol = lerpColor(
            { r: 248 * rl, g: 244 * rl, b: 228 * rl },
            { r: 120, g: 135, b: 158 },
            dmg * 0.68,
          );

          // Sayap kiri (dengan robekan bergerigi saat kondisi rusak)
          ctx.fillStyle = `rgb(${Math.round(lCol.r)},${Math.round(lCol.g)},${Math.round(lCol.b)})`;
          ctx.beginPath();
          ctx.moveTo(ns.x, ns.y);
          if (dmg > 0.22) {
            ctx.lineTo(
              lerp(ns.x, lt.x, 0.55) + 2,
              lerp(ns.y, lt.y, 0.55) - dmg * 4,
            );
            ctx.lineTo(
              lerp(ns.x, lt.x, 0.66) + 7,
              lerp(ns.y, lt.y, 0.66) + dmg * 5,
            );
          }
          ctx.lineTo(lt.x, lt.y);
          if (dmg > 0.15) {
            ctx.lineTo(
              lerp(lt.x, lic.x, 0.45),
              lerp(lt.y, lic.y, 0.45) - dmg * 8,
            );
            ctx.lineTo(
              lerp(lt.x, lic.x, 0.65),
              lerp(lt.y, lic.y, 0.65) + dmg * 2,
            );
          }
          ctx.lineTo(lic.x, lic.y);
          ctx.closePath();
          ctx.fill();

          // Sayap kanan (dengan robekan lebih dalam saat rusak)
          ctx.fillStyle = `rgb(${Math.round(rCol.r)},${Math.round(rCol.g)},${Math.round(rCol.b)})`;
          ctx.beginPath();
          ctx.moveTo(ns.x, ns.y);
          if (dmg > 0.42) {
            ctx.lineTo(
              lerp(ns.x, rt.x, 0.48) - 2,
              lerp(ns.y, rt.y, 0.48) - dmg * 3,
            );
            ctx.lineTo(
              lerp(ns.x, rt.x, 0.6) - 8,
              lerp(ns.y, rt.y, 0.6) + dmg * 6,
            );
          }
          ctx.lineTo(rt.x, rt.y);
          if (dmg > 0.2) {
            ctx.lineTo(
              lerp(rt.x, ric.x, 0.38),
              lerp(rt.y, ric.y, 0.38) - dmg * 10,
            );
            ctx.lineTo(
              lerp(rt.x, ric.x, 0.58),
              lerp(rt.y, ric.y, 0.58) + dmg * 3,
            );
          }
          ctx.lineTo(ric.x, ric.y);
          ctx.closePath();
          ctx.fill();

          ctx.fillStyle = dmg > 0.5 ? "#94a3b8" : "#cbd5e1";
          ctx.beginPath();
          ctx.moveTo(ns.x, ns.y);
          ctx.lineTo(lic.x, lic.y);
          ctx.lineTo(kb.x, kb.y);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = dmg > 0.5 ? "#64748b" : "#94a3b8";
          ctx.beginPath();
          ctx.moveTo(ns.x, ns.y);
          ctx.lineTo(ric.x, ric.y);
          ctx.lineTo(kb.x, kb.y);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle =
            dmg > 0.4
              ? `rgba(226, 232, 240, ${0.85 - dmg * 0.35})`
              : "rgba(255,255,255,0.85)";
          ctx.lineWidth = 1.1;
          ctx.lineJoin = "round";
          ctx.beginPath();
          ctx.moveTo(lt.x, lt.y);
          ctx.lineTo(ns.x, ns.y);
          ctx.lineTo(rt.x, rt.y);
          ctx.stroke();
          ctx.strokeStyle = "rgba(71,85,105,0.45)";
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(ns.x, ns.y);
          ctx.lineTo(kb.x, kb.y);
          ctx.stroke();

          // Noda lecet gelap, garis lipatan kusut & kilatan listrik saat rusak/tertabrak
          if (dmg > 0.08) {
            const sg = ctx.createRadialGradient(-16, 10, 2, -16, 10, 26);
            sg.addColorStop(0, `rgba(15, 23, 42, ${0.34 * dmg})`);
            sg.addColorStop(1, "transparent");
            ctx.fillStyle = sg;
            ctx.beginPath();
            ctx.arc(-16, 10, 26, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = `rgba(51, 65, 85, ${0.8 * dmg})`;
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.moveTo(-28, 7);
            ctx.lineTo(-14, 15);
            ctx.lineTo(-23, 22);
            ctx.moveTo(27, 4);
            ctx.lineTo(14, 13);
            ctx.lineTo(22, 20);
            ctx.moveTo(-6, -14);
            ctx.lineTo(5, -6);
            ctx.lineTo(-4, 2);
            ctx.stroke();

            if (act4HitTimer > 0.35) {
              ctx.strokeStyle = `rgba(221, 214, 254, ${(act4HitTimer - 0.35) * 1.8})`;
              ctx.lineWidth = 1.4;
              ctx.beginPath();
              ctx.moveTo(-32, 16);
              ctx.lineTo(-18, 4);
              ctx.lineTo(-6, -10);
              ctx.lineTo(8, -22);
              ctx.moveTo(28, 12);
              ctx.lineTo(15, 2);
              ctx.stroke();
            }
          }
          ctx.restore();
        },
      };
      const plane = airplane;

      class MistLayer {
        constructor(idx) {
          this.x = rand(0, w);
          this.y = h * (0.45 + idx * 0.16);
          this.vx = (idx % 2 === 0 ? 1 : -1) * (8 + idx * 4);
          this.rx = w * (0.45 + idx * 0.12);
          this.ry = h * 0.14;
        }
        update(dt) {
          this.x += this.vx * dt;
          if (this.x > w + this.rx) this.x = -this.rx;
          if (this.x < -this.rx) this.x = w + this.rx;
        }
        draw(ctx, a) {
          if (a <= 0) return;
          const g = ctx.createRadialGradient(
            this.x,
            this.y,
            10,
            this.x,
            this.y,
            this.rx,
          );
          g.addColorStop(0, `rgba(148,163,184,${0.045 * a})`);
          g.addColorStop(1, "transparent");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.ellipse(this.x, this.y, this.rx, this.ry, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      class Raindrop {
        constructor(layer) {
          this.layer = layer;
          this.reset(true);
        }
        reset(ry = false) {
          this.x = rand(-100, w + 200);
          this.y = ry ? rand(0, h) : rand(-150, -20);
          if (this.layer === 0) {
            this.vy = rand(240, 320);
            this.vx = -22;
            this.len = rand(14, 24);
            this.width = 0.7;
            this.ba = 0.12;
          } else if (this.layer === 1) {
            this.vy = rand(430, 550);
            this.vx = -42;
            this.len = rand(22, 36);
            this.width = 1.15;
            this.ba = 0.28;
          } else {
            this.vy = rand(660, 820);
            this.vx = -64;
            this.len = rand(32, 50);
            this.width = 1.75;
            this.ba = 0.52;
          }
          this.gy = h * (0.68 + rand(0, 0.25));
          this.sf = 1;
        }
        update(dt, auraR, px, py, ro) {
          this.x += this.vx * dt;
          this.y += this.vy * dt;
          if (auraR > 10) {
            const dx = this.x - px,
              dy = this.y - py,
              dist = Math.hypot(dx, dy);
            if (dist < auraR) {
              this.sf = Math.max(0, this.sf - dt * 6.5);
              this.x += (dx / (dist + 1)) * 95 * dt;
            } else this.sf = Math.min(1, this.sf + dt * 3);
          }
          if (this.y >= this.gy) {
            if (this.sf > 0.45 && ro > 0.15) {
              if (this.layer >= 1 && ripples.length < 75 && Math.random() < 0.5)
                ripples.push({
                  x: this.x,
                  y: this.gy,
                  rx: 2,
                  a: this.layer === 2 ? 0.35 : 0.2,
                  spd: this.layer === 2 ? 26 : 18,
                });
              if (
                this.layer === 2 &&
                splashes.length < 90 &&
                Math.random() < 0.6
              ) {
                const c = 2 + Math.floor(rand(0, 2));
                for (let i = 0; i < c; i++)
                  splashes.push({
                    x: this.x,
                    y: this.gy,
                    vx: (Math.random() - 0.5) * 65,
                    vy: rand(-90, -35),
                    a: 0.55,
                    r: rand(0.9, 1.7),
                  });
              }
            }
            this.reset(false);
          }
        }
        draw(ctx, ro) {
          const a = this.ba * ro * this.sf;
          if (a <= 0.01) return;
          ctx.strokeStyle =
            this.layer === 2
              ? `rgba(219,234,254,${a})`
              : `rgba(148,197,255,${a})`;
          ctx.lineWidth = this.width;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(
            this.x - (this.vx / this.vy) * this.len,
            this.y - this.len,
          );
          ctx.lineTo(this.x, this.y);
          ctx.stroke();
        }
      }

      class CrumpledPaper {
        constructor(idx, tot) {
          const sp = Math.min(w * 0.72, 540);
          const nm = tot > 1 ? idx / (tot - 1) - 0.5 : 0;
          this.x = w * 0.5 + nm * sp + rand(-10, 10);
          this.y = h * (0.68 + rand(0, 0.05));
          this.baseY = this.y;
          this.s = rand(18, 28);
          this.rot = rand(0, Math.PI * 2);
          this.baseRot = this.rot;
          this.w = 0;
          this.dry = 0;
          this.sheltered = false;
          this.a = 1;
          this.ms = 1;
          this.v = [];
          for (let i = 0; i < 9; i++) {
            const ang = (i / 9) * Math.PI * 2,
              r = this.s * rand(0.68, 1.1);
            this.v.push({ x: Math.cos(ang) * r, y: Math.sin(ang) * r * 0.78 });
          }
          this.drops = [
            { x: -this.s * 0.35, y: -this.s * 0.2, r: 2.1 },
            { x: this.s * 0.28, y: -this.s * 0.28, r: 1.8 },
            { x: -this.s * 0.1, y: this.s * 0.22, r: 2.3 },
            { x: this.s * 0.36, y: this.s * 0.16, r: 1.7 },
          ];
          this.vy = 0;
          this.liftProg = 0;
        }
        draw(ctx) {
          if (this.a <= 0.01) return;
          ctx.save();
          ctx.translate(this.x, this.y);
          ctx.rotate(this.rot);
          ctx.scale(this.ms, this.ms);
          ctx.globalAlpha = this.a;
          if (act === 1 && !isTransitioning) {
            ctx.fillStyle = "rgba(2,6,23,0.55)";
            ctx.beginPath();
            ctx.ellipse(
              2,
              this.s * 0.55,
              this.s * 0.9,
              this.s * 0.3,
              0,
              0,
              Math.PI * 2,
            );
            ctx.fill();
          }
          if (this.w > 0.2) {
            const g = ctx.createRadialGradient(0, 0, 2, 0, 0, this.s * 1.9);
            g.addColorStop(0, `rgba(253,224,71,${0.26 * this.w})`);
            g.addColorStop(1, "transparent");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(0, 0, this.s * 1.9, 0, Math.PI * 2);
            ctx.fill();
          }
          const bc = lerpColor(
            { r: 100, g: 116, b: 139 },
            { r: 254, g: 243, b: 199 },
            this.w,
          );
          const flat = act === 1 ? (this.sheltered ? 1 : this.dry) : 0;
          const sheetVerts = [
            { x: this.s * 0.88, y: -this.s * 0.65 },
            { x: this.s * 0.94, y: 0 },
            { x: this.s * 0.88, y: this.s * 0.65 },
            { x: 0, y: this.s * 0.72 },
            { x: -this.s * 0.88, y: this.s * 0.65 },
            { x: -this.s * 0.94, y: 0 },
            { x: -this.s * 0.88, y: -this.s * 0.65 },
            { x: 0, y: -this.s * 0.72 },
            { x: this.s * 0.44, y: -this.s * 0.68 },
          ];
          const pts = this.v.map((v, i) => ({
            x: lerp(v.x, sheetVerts[i].x, flat * 0.92),
            y: lerp(v.y, sheetVerts[i].y, flat * 0.92),
          }));
          ctx.fillStyle = `rgb(${Math.round(bc.r)},${Math.round(bc.g)},${Math.round(bc.b)})`;
          ctx.beginPath();
          pts.forEach((v, i) =>
            i === 0 ? ctx.moveTo(v.x, v.y) : ctx.lineTo(v.x, v.y),
          );
          ctx.closePath();
          ctx.fill();
          const sc = lerpColor(
            { r: 51, g: 65, b: 85 },
            { r: 217, g: 185, b: 130 },
            this.w,
          );
          ctx.fillStyle = `rgba(${Math.round(sc.r)},${Math.round(sc.g)},${Math.round(sc.b)},${0.55 * (1 - flat * 0.6)})`;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(pts[1].x, pts[1].y);
          ctx.lineTo(pts[3].x, pts[3].y);
          ctx.lineTo(pts[5].x, pts[5].y);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = `rgba(30,41,59,${(0.45 - this.w * 0.15) * (1 - flat * 0.55)})`;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(pts[0].x * 0.8, pts[0].y * 0.8);
          ctx.lineTo(0, 0);
          ctx.lineTo(pts[4].x * 0.85, pts[4].y * 0.85);
          ctx.moveTo(pts[2].x * 0.75, pts[2].y * 0.75);
          ctx.lineTo(pts[6].x * 0.75, pts[6].y * 0.75);
          ctx.stroke();

          // Tetesan air hujan di permukaan kertas saat belum dikibaskan di Babak 1
          if (act === 1 && !this.sheltered && !isTransitioning) {
            const visibleDrops = Math.ceil((1 - this.dry) * this.drops.length);
            for (let di = 0; di < visibleDrops; di++) {
              const dr = this.drops[di];
              ctx.fillStyle = "rgba(186, 230, 253, 0.78)";
              ctx.beginPath();
              ctx.arc(
                dr.x,
                dr.y,
                dr.r * (0.65 + (1 - this.dry) * 0.35),
                0,
                Math.PI * 2,
              );
              ctx.fill();
            }
          }
          ctx.restore();
        }
      }

      class StarNode {
        constructor(x, y, idx, tint = null, radius = 3.2) {
          this.x = x;
          this.y = y;
          this.idx = idx;
          this.tint = tint;
          this.radius = radius;
          this.con = false;
          this.a = 0;
          this.pulse = rand(0, Math.PI * 2);
        }
        draw(ctx, curIdx, alphaMul = 1, anchorIdx = -1) {
          if (this.a <= 0 || alphaMul <= 0) return;
          ctx.save();
          ctx.translate(this.x, this.y);
          ctx.globalAlpha = this.a * alphaMul;
          if (this.con || this.idx === curIdx || this.idx === anchorIdx) {
            const r = this.con ? 22 : 16 + Math.sin(this.pulse) * 5;
            const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
            g.addColorStop(0, this.tint || "rgba(253,230,138,0.82)");
            g.addColorStop(1, "transparent");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, Math.PI * 2);
            ctx.fill();
          }
          if (
            this.idx === anchorIdx ||
            (anchorIdx === -1 && this.idx === curIdx)
          ) {
            const ringR = 11 + Math.sin(this.pulse * 1.4) * 3;
            ctx.strokeStyle =
              this.idx === anchorIdx
                ? "rgba(254, 240, 138, 0.72)"
                : "rgba(254, 240, 138, 0.45)";
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(0, 0, ringR, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.fillStyle = this.con
            ? this.tint
              ? "#fef3c7"
              : "#ffffff"
            : "#94a3b8";
          ctx.beginPath();
          ctx.arc(0, 0, this.con ? this.radius : 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      class VolumetricCloud {
        constructor(ry = true) {
          this.x = rand(-60, w + 60);
          this.y = ry ? rand(-40, h) : rand(-280, -140);
          this.vy = rand(22, 46);
          this.vx = rand(-10, 10);
          this.s = rand(1.05, 2.15);
          this.a = rand(0.16, 0.34);
          this.puffs = [
            { dx: 0, dy: 4, r: 68, top: false },
            { dx: -52, dy: 12, r: 52, top: false },
            { dx: 54, dy: 14, r: 54, top: false },
            { dx: -26, dy: -16, r: 48, top: true },
            { dx: 26, dy: -14, r: 50, top: true },
            { dx: 0, dy: -26, r: 46, top: true },
            { dx: -78, dy: 20, r: 38, top: false },
            { dx: 82, dy: 20, r: 40, top: false },
          ];
        }
        draw(ctx, wth = 0) {
          if (this.a <= 0.005) return;
          ctx.save();
          ctx.translate(this.x, this.y);
          ctx.scale(this.s, this.s * 0.58);
          const baseCol = lerpColor(
            { r: 71, g: 85, b: 135 },
            { r: 108, g: 112, b: 168 },
            wth,
          );
          const rimCol = lerpColor(
            { r: 165, g: 180, b: 252 },
            { r: 253, g: 210, b: 175 },
            wth,
          );
          this.puffs.forEach((p) => {
            const c = p.top ? rimCol : baseCol;
            const g = ctx.createRadialGradient(
              p.dx,
              p.dy - 10,
              4,
              p.dx,
              p.dy,
              p.r,
            );
            const alpha = this.a * (p.top ? 0.95 : 0.85);
            g.addColorStop(
              0,
              `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${alpha})`,
            );
            g.addColorStop(
              0.48,
              `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${alpha * 0.42})`,
            );
            g.addColorStop(1, "transparent");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(p.dx, p.dy, p.r, 0, Math.PI * 2);
            ctx.fill();
          });
          ctx.restore();
        }
      }

      function drawStardustList(dt, fadeRate = 1.2) {
        for (let i = stardust.length - 1; i >= 0; i--) {
          const s = stardust[i];
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          s.a -= dt * fadeRate;
          if (s.a <= 0) {
            stardust.splice(i, 1);
            continue;
          }
          const twinkle =
            0.75 + 0.25 * Math.sin(totalTime * 10 + (s.tw || i * 0.7));
          const alpha = Math.max(0, Math.min(1, s.a * twinkle));
          const haloR = s.s * 3.8;
          const g = ctx.createRadialGradient(s.x, s.y, 0.2, s.x, s.y, haloR);
          g.addColorStop(0, `rgba(255, 251, 235, ${alpha})`);
          g.addColorStop(0.4, `rgba(253, 230, 138, ${alpha * 0.45})`);
          g.addColorStop(1, "transparent");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(s.x, s.y, haloR, 0, Math.PI * 2);
          ctx.fill();

          if (s.s > 1.35) {
            const r = s.s * 1.9;
            ctx.strokeStyle = `rgba(255, 255, 255, ${alpha * 0.75})`;
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(s.x - r, s.y);
            ctx.lineTo(s.x + r, s.y);
            ctx.moveTo(s.x, s.y - r);
            ctx.lineTo(s.x, s.y + r);
            ctx.stroke();
          }
        }
      }

      function getResponsiveScale() {
        const minDim = Math.min(w, h);
        return minDim < 450
          ? 0.64
          : minDim < 620
            ? 0.74
            : minDim < 820
              ? 0.88
              : 1;
      }

      class LightOrb {
        constructor(delay) {
          const sc = getResponsiveScale();
          this.delay = delay;
          this.x = w * (0.18 + rand(0, 0.64));
          this.y = rand(-120, -40);
          this.vy = rand(48, 70) * Math.max(0.72, Math.min(1, h / 650));
          this.sway = rand(0, Math.PI * 2);
          this.col = false;
          this.a = 1;
          this.sc = sc;
        }
        draw(ctx) {
          if (this.delay > 0 || this.a <= 0.01) return;
          const pulse = 1 + Math.sin(totalTime * 4 + this.sway) * 0.12;
          ctx.save();
          ctx.translate(this.x, this.y);
          ctx.scale(this.sc, this.sc);
          ctx.globalAlpha = this.a;

          const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 40 * pulse);
          g.addColorStop(0, "rgba(255, 251, 235, 0.95)");
          g.addColorStop(0.35, "rgba(253, 224, 71, 0.36)");
          g.addColorStop(0.7, "rgba(251, 146, 60, 0.12)");
          g.addColorStop(1, "transparent");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, 40 * pulse, 0, Math.PI * 2);
          ctx.fill();

          ctx.save();
          ctx.rotate(totalTime * 1.6 + this.sway);
          ctx.strokeStyle = "rgba(254, 243, 199, 0.52)";
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.ellipse(0, 0, 17, 10, 0.4, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
          ctx.beginPath();
          ctx.arc(17 * Math.cos(0.4), 17 * Math.sin(0.4), 1.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          // Inti bintang 4 sudut
          const sr = 9.5 * pulse;
          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.moveTo(0, -sr);
          ctx.quadraticCurveTo(1.8, -1.8, sr, 0);
          ctx.quadraticCurveTo(1.8, 1.8, 0, sr);
          ctx.quadraticCurveTo(-1.8, 1.8, -sr, 0);
          ctx.quadraticCurveTo(-1.8, -1.8, 0, -sr);
          ctx.fill();
          ctx.restore();
        }
      }

      function drawBouquet(ctxLocal, x, y, scale, alpha) {
        if (alpha <= 0.01 || scale <= 0.01) return;
        ctxLocal.save();
        ctxLocal.translate(x, y);
        ctxLocal.scale(scale, scale);
        ctxLocal.globalAlpha = alpha;
        const g = ctxLocal.createRadialGradient(0, -10, 15, 0, -10, 260);
        g.addColorStop(0, "rgba(254,243,199,0.4)");
        g.addColorStop(0.4, "rgba(244,172,183,0.15)");
        g.addColorStop(1, "transparent");
        ctxLocal.fillStyle = g;
        ctxLocal.beginPath();
        ctxLocal.arc(0, -10, 260, 0, Math.PI * 2);
        ctxLocal.fill();

        if (bqImg.complete && bqImg.naturalWidth > 0) {
          const a = bqImg.naturalWidth / bqImg.naturalHeight;
          const dw = 360,
            dh = 360 / a;
          ctxLocal.shadowColor = "rgba(0,0,0,0.5)";
          ctxLocal.shadowBlur = 25;
          ctxLocal.shadowOffsetY = 15;
          ctxLocal.drawImage(bqImg, -dw / 2, -dh / 2, dw, dh);
        } else {
          ctxLocal.fillStyle = "#446373";
          ctxLocal.beginPath();
          ctxLocal.moveTo(0, 50);
          ctxLocal.lineTo(40, -50);
          ctxLocal.lineTo(-40, -50);
          ctxLocal.fill();
          ctxLocal.fillStyle = "#fbcfe8";
          ctxLocal.beginPath();
          ctxLocal.arc(0, -50, 45, 0, Math.PI * 2);
          ctxLocal.fill();
          ctxLocal.fillStyle = "white";
          ctxLocal.textAlign = "center";
          ctxLocal.fillText("Gambar Bouquet", 0, -50);
        }
        ctxLocal.restore();
      }

      function drawSingleRose(ctxLocal, x, y, scale, bloomProg, alpha) {
        if (alpha <= 0.01 || scale <= 0.01) return;
        const b = Math.max(0, Math.min(1, bloomProg));
        const droop = 1 - b;
        ctxLocal.save();
        ctxLocal.translate(x, y);
        ctxLocal.scale(scale, scale);
        ctxLocal.globalAlpha = alpha;

        // Batang elegan yang sedikit menunduk saat layu dan tegak saat mekar
        const topX = droop * 14;
        const topY = -20 + droop * 8;
        const stemG = ctxLocal.createLinearGradient(0, 145, topX, topY);
        stemG.addColorStop(0, b < 0.35 ? "#2e4a3b" : "#14532d");
        stemG.addColorStop(0.6, b < 0.35 ? "#3f624e" : "#16a34a");
        stemG.addColorStop(1, b < 0.35 ? "#4d705c" : "#4ade80");
        ctxLocal.strokeStyle = stemG;
        ctxLocal.lineWidth = 6.2;
        ctxLocal.lineCap = "round";
        ctxLocal.beginPath();
        ctxLocal.moveTo(0, 145);
        ctxLocal.quadraticCurveTo(8 + droop * 12, 62, topX, topY);
        ctxLocal.stroke();

        // Duri kecil halus pada batang
        ctxLocal.fillStyle = b < 0.35 ? "#3b5747" : "#15803d";
        [
          [5, 102, 1],
          [6, 54, -1],
        ].forEach(([tx, ty, dir]) => {
          ctxLocal.beginPath();
          ctxLocal.moveTo(tx, ty - 4);
          ctxLocal.quadraticCurveTo(tx + dir * 7, ty - 2, tx + dir * 9, ty + 2);
          ctxLocal.quadraticCurveTo(tx + dir * 4, ty + 3, tx, ty + 4);
          ctxLocal.closePath();
          ctxLocal.fill();
        });

        // Daun berlapis gradasi yang sedikit terkulai saat layu dan terangkat segar saat mekar
        const drawLeaf = (lx, ly, ang, scx) => {
          ctxLocal.save();
          ctxLocal.translate(lx, ly);
          ctxLocal.rotate(ang + droop * 0.28 * (scx > 0 ? 1 : -1));
          ctxLocal.scale(scx, 1);
          const leafG = ctxLocal.createLinearGradient(0, -14, 60, 14);
          leafG.addColorStop(0, b < 0.35 ? "#3b5949" : "#15803d");
          leafG.addColorStop(0.55, b < 0.35 ? "#527562" : "#22c55e");
          leafG.addColorStop(1, b < 0.35 ? "#648573" : "#86efac");
          ctxLocal.fillStyle = leafG;
          ctxLocal.beginPath();
          ctxLocal.moveTo(0, 0);
          ctxLocal.bezierCurveTo(16, -21, 46, -16, 62, 0);
          ctxLocal.bezierCurveTo(46, 16, 16, 21, 0, 0);
          ctxLocal.fill();

          ctxLocal.strokeStyle =
            b < 0.35 ? "rgba(25, 42, 34, 0.55)" : "rgba(20, 83, 45, 0.55)";
          ctxLocal.lineWidth = 1.4;
          ctxLocal.beginPath();
          ctxLocal.moveTo(3, 0);
          ctxLocal.quadraticCurveTo(30, -1, 54, 0);
          ctxLocal.moveTo(20, 0);
          ctxLocal.lineTo(30, -7);
          ctxLocal.moveTo(32, 0);
          ctxLocal.lineTo(41, 6);
          ctxLocal.stroke();
          ctxLocal.restore();
        };
        drawLeaf(4 + droop * 3, 76, -0.42, 1);
        drawLeaf(5 + droop * 6, 36, 0.48, -0.88);

        // Kepala bunga (menunduk lembut saat layu, tegak & bersinar saat mekar)
        ctxLocal.save();
        ctxLocal.translate(topX, topY);
        ctxLocal.rotate(droop * 0.22);

        // Pendar lembut di belakang mawar saat mekar
        if (b > 0.15) {
          const bloomHalo = ctxLocal.createRadialGradient(
            0,
            -30,
            4,
            0,
            -30,
            78 + 26 * b,
          );
          bloomHalo.addColorStop(0, `rgba(251, 207, 232, ${0.34 * b})`);
          bloomHalo.addColorStop(0.5, `rgba(244, 114, 182, ${0.14 * b})`);
          bloomHalo.addColorStop(1, "transparent");
          ctxLocal.fillStyle = bloomHalo;
          ctxLocal.beginPath();
          ctxLocal.arc(0, -30, 78 + 26 * b, 0, Math.PI * 2);
          ctxLocal.fill();
        }

        // Helper gambar kelopak mawar organik berbentuk cawan/hati lembut
        const drawPetal = (wP, hP, cTop, cBot, rimAlpha) => {
          const pg = ctxLocal.createLinearGradient(0, -hP, 0, 4);
          pg.addColorStop(0, cTop);
          pg.addColorStop(1, cBot);
          ctxLocal.fillStyle = pg;
          ctxLocal.beginPath();
          ctxLocal.moveTo(0, 4);
          ctxLocal.bezierCurveTo(
            -wP * 1.15,
            -hP * 0.2,
            -wP * 1.05,
            -hP * 0.92,
            -wP * 0.28,
            -hP,
          );
          ctxLocal.quadraticCurveTo(0, -hP * 0.92, wP * 0.28, -hP);
          ctxLocal.bezierCurveTo(
            wP * 1.05,
            -hP * 0.92,
            wP * 1.15,
            -hP * 0.2,
            0,
            4,
          );
          ctxLocal.closePath();
          ctxLocal.fill();
          if (rimAlpha > 0.01) {
            ctxLocal.strokeStyle = `rgba(255, 245, 250, ${rimAlpha})`;
            ctxLocal.lineWidth = 1.2;
            ctxLocal.stroke();
          }
        };

        // Kelopak luar yang mengembang saat mekar, menguncup rapat saat layu
        const outerAngles = [-1.05, -0.54, 0, 0.54, 1.05];
        outerAngles.forEach((a, idx) => {
          ctxLocal.save();
          ctxLocal.translate(0, -6);
          ctxLocal.rotate(a * (0.18 + 0.82 * b));
          const cTop =
            b < 0.35
              ? idx % 2 === 0
                ? "#9e8b95"
                : "#86737d"
              : idx % 2 === 0
                ? "#fce7f3"
                : "#fbcfe8";
          const cBot =
            b < 0.35 ? "#57434e" : idx % 2 === 0 ? "#f472b6" : "#ec4899";
          drawPetal(18 + 16 * b, 42 + 18 * b, cTop, cBot, 0.12 + 0.32 * b);
          ctxLocal.restore();
        });

        // Kelopak tengah berlapis
        const midAngles = [-0.68, -0.22, 0.22, 0.68];
        midAngles.forEach((a, idx) => {
          ctxLocal.save();
          ctxLocal.translate(0, -8);
          ctxLocal.rotate(a * (0.14 + 0.72 * b));
          const cTop =
            b < 0.35 ? "#8a7580" : idx % 2 === 0 ? "#f9a8d4" : "#f472b6";
          const cBot = b < 0.35 ? "#4a3641" : "#db2777";
          drawPetal(15 + 12 * b, 38 + 14 * b, cTop, cBot, 0.1 + 0.28 * b);
          ctxLocal.restore();
        });

        // Inti kuncup mawar di tengah
        ctxLocal.save();
        ctxLocal.translate(0, -10);
        drawPetal(
          13 + 8 * b,
          34 + 10 * b,
          b < 0.35 ? "#78626d" : "#f472b6",
          b < 0.35 ? "#3b2833" : "#9d174d",
          0.08 + 0.22 * b,
        );
        // Lipatan spiral lembut di jantung mawar
        ctxLocal.strokeStyle =
          b < 0.35 ? "rgba(42, 26, 36, 0.55)" : "rgba(253, 242, 248, 0.52)";
        ctxLocal.lineWidth = 1.6;
        ctxLocal.lineCap = "round";
        ctxLocal.beginPath();
        ctxLocal.arc(0, -18 - 4 * b, 5 + 3.5 * b, 0.3, Math.PI * 1.45);
        ctxLocal.stroke();
        ctxLocal.beginPath();
        ctxLocal.arc(
          0,
          -18 - 4 * b,
          2.6 + 2 * b,
          Math.PI * 0.9,
          Math.PI * 2.15,
        );
        ctxLocal.stroke();

        // Serbuk sari keemasan lembut saat mekar
        if (b > 0.25) {
          ctxLocal.fillStyle = `rgba(254, 240, 138, ${0.9 * b})`;
          ctxLocal.beginPath();
          ctxLocal.arc(0, -18 - 4 * b, 2.8 * b, 0, Math.PI * 2);
          ctxLocal.fill();
        }
        ctxLocal.restore();

        // Kelopak pelindung bawah (sepal) menyatu membungkus pangkal bunga
        const sepalCol = b < 0.35 ? "#2e4a3b" : "#15803d";
        const sepalHi = b < 0.35 ? "#466855" : "#22c55e";
        [-0.75, -0.28, 0.28, 0.75].forEach((sa, si) => {
          ctxLocal.save();
          ctxLocal.translate(0, -2);
          ctxLocal.rotate(sa * (0.55 + 0.45 * b));
          ctxLocal.fillStyle = si % 2 === 0 ? sepalCol : sepalHi;
          ctxLocal.beginPath();
          ctxLocal.moveTo(0, 4);
          ctxLocal.quadraticCurveTo(-7, -8, 0, -20 - 4 * (1 - b));
          ctxLocal.quadraticCurveTo(7, -8, 0, 4);
          ctxLocal.closePath();
          ctxLocal.fill();
          ctxLocal.restore();
        });

        ctxLocal.restore();
        ctxLocal.restore();
      }

      function getBouquetLayout(bob = true) {
        const aspect =
          bqImg.complete && bqImg.naturalWidth > 0
            ? bqImg.naturalWidth / bqImg.naturalHeight
            : 295 / 375;
        const baseW = 360;
        const baseH = baseW / aspect;
        const maxW = Math.min(w * 0.68, 340);
        const maxH = Math.min(h * 0.44, 420);
        const sc = Math.min(maxW / baseW, maxH / baseH);
        const bx = cx;
        const by = h * 0.58 + (bob ? Math.sin(totalTime * 1.5) * 6 : 0);
        return { bx, by, sc, bw: baseW * sc, bh: baseH * sc };
      }

      class SkyLantern {
        constructor(x, y, layer, vx = 0, vyBoost = 0) {
          this.layer = layer;
          this.x = x;
          this.y = y;
          const ls = layer === 0 ? 0.55 : layer === 1 ? 0.9 : 1.3;
          this.s = ls * rand(0.85, 1.15);
          this.vx = vx;
          this.vy = -(24 + layer * 12 + rand(0, 14) + vyBoost);
          this.sa = 10 + layer * 8;
          this.sf = rand(0.6, 1.1);
          this.p = rand(0, Math.PI * 2);
          this.fp = rand(0, Math.PI * 2);
          this.a = 0;
        }
        update(dt) {
          this.y += this.vy * dt;
          this.x += this.vx * dt;
          this.vx *= Math.pow(0.25, dt);
          this.p += dt * 0.6;
          this.fp += dt * 7.5;
          this.x += Math.cos(this.p) * this.sa * dt;
          if (this.a < 0.96) this.a = Math.min(0.96, this.a + dt * 0.65);
        }
        draw(ctx) {
          if (this.a <= 0.01) return;
          const flk = 0.88 + 0.12 * Math.sin(this.fp);
          const da = this.layer === 0 ? 0.68 : this.layer === 1 ? 0.88 : 0.98;
          ctx.save();
          ctx.translate(this.x, this.y);
          ctx.rotate(Math.cos(this.p) * 0.05);
          ctx.scale(this.s, this.s);
          ctx.globalAlpha = this.a * da;
          const hR = 68 * flk;
          const hG = ctx.createRadialGradient(0, 2, 4, 0, 2, hR);
          hG.addColorStop(0, "rgba(255,224,130,0.42)");
          hG.addColorStop(0.45, "rgba(249,115,22,0.16)");
          hG.addColorStop(1, "transparent");
          ctx.fillStyle = hG;
          ctx.beginPath();
          ctx.arc(0, 2, hR, 0, Math.PI * 2);
          ctx.fill();

          const bG = ctx.createLinearGradient(0, -24, 0, 20);
          bG.addColorStop(0, "#fed7aa");
          bG.addColorStop(0.45, "#fb923c");
          bG.addColorStop(0.85, "#fef08a");
          bG.addColorStop(1, "#ea580c");
          ctx.fillStyle = bG;
          ctx.beginPath();
          ctx.moveTo(-11, -24);
          ctx.quadraticCurveTo(0, -27, 11, -24);
          ctx.bezierCurveTo(19, -10, 17, 6, 10, 20);
          ctx.lineTo(-10, 20);
          ctx.bezierCurveTo(-17, 6, -19, -10, -11, -24);
          ctx.fill();
          ctx.strokeStyle = "rgba(154,52,18,0.28)";
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(-5, -25);
          ctx.bezierCurveTo(-9, -8, -8, 6, -4, 20);
          ctx.moveTo(5, -25);
          ctx.bezierCurveTo(9, -8, 8, 6, 4, 20);
          ctx.stroke();
          ctx.fillStyle = "#431407";
          ctx.fillRect(-10, 19, 20, 2.5);
          const fG = ctx.createRadialGradient(0, 12, 1, 0, 10, 13 * flk);
          fG.addColorStop(0, "#fff");
          fG.addColorStop(0.4, "#fef08a");
          fG.addColorStop(1, "transparent");
          ctx.fillStyle = fG;
          ctx.beginPath();
          ctx.arc(0, 10, 13 * flk, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      class FloatingPetal {
        constructor(x, y) {
          this.x = x;
          this.y = y;
          this.vx = rand(-19, 19);
          this.vy = rand(18, 46);
          this.rot = rand(0, Math.PI * 2);
          this.rs = rand(-1.1, 1.1);
          this.sw = rand(0, Math.PI * 2);
          this.c = ["#fbcfe8", "#e9d5ff", "#bae6fd", "#fef3c7"][
            Math.floor(rand(0, 4))
          ];
          this.a = 0.85;
          this.s = rand(4.5, 8);
          this.dist = 0;
          this.ang = 0;
        }
        draw(ctx) {
          if (this.a <= 0.01) return;
          ctx.save();
          ctx.translate(this.x, this.y);
          ctx.rotate(this.rot);
          ctx.globalAlpha = this.a;
          ctx.fillStyle = this.c;
          ctx.beginPath();
          ctx.moveTo(0, -this.s);
          ctx.bezierCurveTo(
            this.s,
            -this.s * 0.4,
            this.s * 0.8,
            this.s,
            0,
            this.s,
          );
          ctx.bezierCurveTo(
            -this.s * 0.8,
            this.s,
            -this.s,
            -this.s * 0.4,
            0,
            -this.s,
          );
          ctx.fill();
          ctx.restore();
        }
      }

      class Toga {
        constructor(x, y, vx = null, vy = null) {
          const hSc = Math.max(0.58, Math.min(1, h / 720));
          this.x = x;
          this.y = y;
          this.vx = vx !== null ? vx : rand(-220, 220) * hSc;
          this.vy = vy !== null ? vy : rand(-880, -600) * Math.sqrt(hSc);
          this.rot = rand(0, Math.PI);
          this.rs = rand(-5, 5);
          this.sc = 1.3 * Math.max(0.72, Math.min(1, Math.min(w, h) / 620));
        }
        draw(ctx) {
          ctx.save();
          ctx.translate(this.x, this.y);
          ctx.rotate(this.rot);
          ctx.scale(this.sc, this.sc);
          ctx.fillStyle = "#1e293b";
          ctx.beginPath();
          ctx.moveTo(0, -8);
          ctx.lineTo(15, 0);
          ctx.lineTo(0, 8);
          ctx.lineTo(-15, 0);
          ctx.fill();
          ctx.fillRect(-8, 2, 16, 6);
          ctx.strokeStyle = "#fbbf24";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(12, 10);
          ctx.stroke();
          ctx.restore();
        }
      }
      class Firework {
        constructor(x, y, c) {
          const fwSc = Math.max(0.56, Math.min(1, Math.min(w, h) / 680));
          this.x = x;
          this.y = y;
          const a = rand(0, Math.PI * 2),
            s = rand(50, 250) * fwSc;
          this.vx = Math.cos(a) * s;
          this.vy = Math.sin(a) * s;
          this.r = Math.max(1.4, 2.5 * fwSc);
          this.c = c;
          this.a = 1;
        }
        draw(ctx) {
          if (this.a <= 0) return;
          ctx.fillStyle = this.c;
          ctx.globalAlpha = this.a;
          ctx.beginPath();
          ctx.arc(this.x, this.y, this.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }

      let act1Shelter = 0,
        act1Steps = [],
        act1CurStep = 0,
        act1WalkerX = 0,
        act1WalkerY = 0,
        act1StepAnim = 0,
        act1WalkPhase = 0,
        act1Dist = 0,
        act1WalkSpeed = 0,
        act1SlowTimer = 0,
        act1Cutscene = 0,
        act1CutsceneLit = false,
        act1Puddles = [],
        act1Milestones = [],
        act1GroundMarks = [];
      ((act1ActivePaper = null),
        (act1PrevX = 0),
        (act1PrevY = 0),
        (act1WasDown = false),
        (act1SwipeTrail = []));
      let rainOpacity = 1.0;
      let act2Clicks = 0,
        act2ActivePaper = null,
        act2HoldConsumed = false,
        act2WasDown = false,
        act2LanternGlow = 0,
        act2Cutscene = 0,
        act2CutsceneLaunched = false,
        act2LanternLiftY = 0,
        act3Cutscene = 0,
        act3Intro = 0,
        act3CamScrollY = 0;
      const CONSTELLATIONS = [
        {
          name: "CASSIOPEIA",
          pts: [
            { x: -0.95, y: -0.35 }, // Caph
            { x: -0.45, y: 0.38 }, // Schedar
            { x: 0.02, y: -0.1 }, // Navi
            { x: 0.52, y: 0.44 }, // Ruchbah
            { x: 0.95, y: -0.32 }, // Segin
          ],
          closePair: null,
        },
        {
          name: "URSA MAJOR",
          pts: [
            { x: -1.0, y: -0.22 }, // Alkaid
            { x: -0.62, y: -0.32 }, // Mizar
            { x: -0.3, y: -0.14 }, // Alioth
            { x: 0.04, y: -0.02 }, // Megrez
            { x: 0.14, y: 0.44 }, // Phecda
            { x: 0.74, y: 0.48 }, // Merak
            { x: 0.92, y: -0.16, r: 4.0 }, // Dubhe
          ],
          closePair: [6, 3], // Menutup mangkuk Biduk Besar (Dubhe -> Megrez)
        },
        {
          name: "SCORPIUS",
          pts: [
            { x: -0.78, y: -0.62 }, // Graffias
            { x: -0.88, y: -0.28 }, // Dschubba
            { x: -0.46, y: -0.12, tint: "rgba(253,186,116,0.95)", r: 4.4 }, // Antares
            { x: -0.22, y: 0.14 }, // Tau
            { x: 0.02, y: 0.42 }, // Epsilon
            { x: 0.34, y: 0.62 }, // Zeta
            { x: 0.72, y: 0.56 }, // Sargas
            { x: 0.84, y: 0.22 }, // Shaula
          ],
          closePair: null,
        },
      ];
      let act3Stage = 0,
        act3Cur = 0,
        act3Lines = [],
        act3Completed = [],
        act3BgStars = [],
        act3HoldTimer = 0,
        act3Done = false,
        act3Dragging = false,
        act3WasDown = false,
        act3PrevTipX = 0,
        act3PrevTipY = 0;
      let act4Thrust = 0,
        act4Alt = 0,
        act4PlaneX = 0,
        act4Hazards = [],
        act4Boosts = [],
        act4HitTimer = 0,
        act4Cond = 100,
        act4Stalled = false,
        act4RepairPulse = 0,
        act4Scraps = [],
        act4Cutscene = 0;
      let act5Caught = 0,
        act5Cutscene = 0;
      let act6Rub = 0,
        act6Landed = false,
        act6BrushPrev = null,
        act6Cells = [],
        act6Animals = [],
        act6Cutscene = 0;
      let act7Rub = 0,
        act7BrushPrev = null,
        act7Samples = [],
        act7BloomSounded = false,
        act7Prog = 0,
        act7Orbs = [],
        act7ShieldX = 0,
        act7ShieldY = 0,
        act7Shake = 0,
        act7SpawnTimer = 0,
        bqScale = 0,
        bqAlpha = 0;
      let act8Count = 0,
        act8Held = null,
        act8Targets = [],
        act8Sparks = [],
        act8Aiming = false,
        act8DragStartX = 0,
        act8DragStartY = 0,
        act8PullX = 0,
        act8PullY = 0,
        act8Recoil = 0,
        act8Intro = 0,
        act8Cutscene = 0,
        act9Cutscene = 0;
      let act9Vortex = 0,
        act9Dir = 1,
        act9SwirlR = 220,
        act9Tight = 0,
        windStreams = [],
        act9Trail = [],
        act9Bloom = 0;
      let act10FrameProg = 0,
        act10PopupProg = 0,
        act10PopupSounded = false,
        act10CheerProg = 0,
        act10CheerBurst = false,
        act10FlashAlpha = 0,
        act10PhotoCaptured = false,
        act10PhotoClosed = false,
        act10PhotoDisplayProg = 0,
        act10FrameNodes = [],
        act10BgStars = [],
        act10Bokeh = [];
      let requestPhotoCapture = false,
        act10PhotoCanvas = null;

      function setupAct(n) {
        if (n === 1) {
          rainOpacity = 1.0;
          act1ActivePaper = null;
          act1WasDown = input.isDown;
          act1PrevX = input.x;
          act1PrevY = input.y;
          act1SwipeTrail = [];
          mistLayers = [];
          raindrops = [];
          ripples = [];
          splashes = [];
          crumpledPapers = [];
          goldenMotes = [];
          act1Steps = [];
          act1CurStep = 0;
          act1StepAnim = 0;
          act1WalkPhase = 0;
          act1Dist = 0;
          act1WalkSpeed = 0;
          act1SlowTimer = 0;
          act1Cutscene = 0;
          act1CutsceneLit = false;
          act1Puddles = [];
          act1Milestones = [];
          act1GroundMarks = [];
          for (let i = 0; i < 4; i++) mistLayers.push(new MistLayer(i));
          for (let i = 0; i < 120; i++) raindrops.push(new Raindrop(0));
          for (let i = 0; i < 95; i++) raindrops.push(new Raindrop(1));
          for (let i = 0; i < 45; i++) raindrops.push(new Raindrop(2));

          const roadTop = h * 0.64;
          const roadBot = h * 0.88;
          act1WalkerX = Math.max(76, w * 0.18);
          act1WalkerY = (roadTop + roadBot) * 0.5;

          for (let i = 0; i < 14; i++) {
            act1GroundMarks.push({
              x: rand(0, w),
              y: rand(roadTop + 10, roadBot - 10),
              len: rand(14, 34),
              a: rand(0.08, 0.22),
            });
          }
          for (let i = 0; i < 4; i++) {
            act1Puddles.push({
              x: w * 0.48 + i * Math.max(190, w * 0.28) + rand(-25, 25),
              y: rand(roadTop + 20, roadBot - 20),
              rx: rand(26, 38),
              ry: rand(10, 14),
              hit: false,
            });
          }
          for (let i = 0; i < 3; i++) {
            act1Milestones.push({
              x: w * 0.42 + i * Math.max(250, w * 0.36),
              y: roadTop - 6,
              lit: false,
              glow: 0,
            });
          }
        }
        if (n === 2) {
          fireflies = [];
          act2Clicks = 0;
          act2ActivePaper = null;
          act2HoldConsumed = false;
          act2WasDown = input.isDown;
          act2LanternGlow = 0;
          act2Cutscene = 0;
          act2CutsceneLaunched = false;
          act2LanternLiftY = 0;
          if (crumpledPapers.length === 0) {
            const pc = w < 600 ? 6 : 8;
            for (let i = 0; i < pc; i++)
              crumpledPapers.push(new CrumpledPaper(i, pc));
          }
          const placed = [];
          const minSep = Math.max(66, Math.min(w, h) * 0.14);
          const lanternClear = Math.max(76, Math.min(w, h) * 0.22);
          const lx = cx,
            ly = h * 0.57;
          crumpledPapers.forEach((p, idx) => {
            let px = w * 0.2,
              py = h * 0.55;
            for (let tries = 0; tries < 100; tries++) {
              const tx = rand(w * 0.1, w * 0.9);
              const ty = rand(h < 500 ? h * 0.38 : h * 0.34, h * 0.8);
              if (
                Math.hypot(tx - lx, ty - ly) >= lanternClear &&
                placed.every((o) => Math.hypot(o.x - tx, o.y - ty) >= minSep)
              ) {
                px = tx;
                py = ty;
                break;
              }
            }
            placed.push({ x: px, y: py });
            p.x = px;
            p.y = py;
            p.homeX = px;
            p.homeY = py;
            p.rot = p.baseRot !== undefined ? p.baseRot : rand(0, Math.PI * 2);
            p.ms = 1;
            p.liftProg = 0;
            p.charge = 0;
            p.glintPhase = idx * 1.1 + rand(0, 1.5);
            p.w = 0.03;
            p.a = 1;
          });
          for (let i = 0; i < 16; i++) {
            fireflies.push({
              x: rand(w * 0.08, w * 0.92),
              y: rand(h * 0.25, h * 0.88),
              vx: rand(-18, 18),
              vy: rand(-14, 14),
              a: rand(0.25, 0.7),
              s: rand(1.1, 2.2),
              ambient: true,
              phase: rand(0, Math.PI * 2),
            });
          }
        }
        if (n === 3) {
          if (act3Stage === 0) {
            act3Completed = [];
            act3Done = false;
            ((act3Cutscene = 0), (act3Intro = 0), (act3CamScrollY = 0));
          }
          starNodes = [];
          act3Cur = 0;
          act3Lines = [];
          act3HoldTimer = 0;
          act3Dragging = false;
          act3WasDown = input.isDown;
          if (act3BgStars.length === 0) {
            for (let i = 0; i < 48; i++) {
              act3BgStars.push({
                x: rand(0.03, 0.97) * w,
                y: rand(0.06, 0.88) * h,
                r: rand(0.6, 1.5),
                phase: rand(0, Math.PI * 2),
                spd: rand(1.2, 2.8),
              });
            }
          }
          const cDef = CONSTELLATIONS[act3Stage];
          const isLandscape = w >= h * 1.15;
          const shortMob = isLandscape && h < 500;
          const zones = isLandscape
            ? [
                {
                  ax: w * 0.22,
                  ay: shortMob ? h * 0.56 : h * 0.5,
                  sc: shortMob
                    ? Math.min(w * 0.12, h * 0.16)
                    : Math.min(w * 0.14, h * 0.19),
                },
                {
                  ax: w * 0.5,
                  ay: shortMob ? h * 0.65 : h * 0.64,
                  sc: shortMob
                    ? Math.min(w * 0.13, h * 0.17)
                    : Math.min(w * 0.16, h * 0.21),
                },
                {
                  ax: w * 0.78,
                  ay: shortMob ? h * 0.57 : h * 0.52,
                  sc: shortMob
                    ? Math.min(w * 0.13, h * 0.17)
                    : Math.min(w * 0.15, h * 0.21),
                },
              ]
            : [
                {
                  ax: w * 0.33,
                  ay: h * 0.41,
                  sc: Math.min(w * 0.24, h * 0.11),
                },
                { ax: w * 0.6, ay: h * 0.57, sc: Math.min(w * 0.26, h * 0.12) },
                {
                  ax: w * 0.46,
                  ay: h * 0.72,
                  sc: Math.min(w * 0.25, h * 0.12),
                },
              ];
          const z = zones[act3Stage];
          cDef.pts.forEach((p, i) =>
            starNodes.push(
              new StarNode(
                z.ax + p.x * z.sc,
                z.ay + p.y * z.sc,
                i,
                p.tint || null,
                p.r || 3.2,
              ),
            ),
          );
        }
        if (n === 4) {
          const sc4 = getResponsiveScale();
          airplane.x = cx;
          airplane.y = h * 0.94;
          airplane.vx = 0;
          airplane.vy = 0;
          airplane.bank = 0;
          airplane.pitch = 0;
          airplane.scale = sc4;
          airplane.a = 0;
          airplane.trailL = [];
          airplane.trailR = [];
          act4Alt = 0;
          act4Thrust = 0;
          act4PlaneX = cx;
          act4HitTimer = 0;
          act4Cond = 100;
          act4Stalled = false;
          act4Cutscene = 0;
          act4RepairPulse = 0;
          act4Hazards = [];
          act4Boosts = [];
          act4Scraps = [];
          shockwaves = [];
          for (let i = 0; i < 8; i++) {
            const baseR = rand(56, 84) * sc4;
            const nearCenter = i % 2 === 0;
            act4Hazards.push({
              x: nearCenter ? cx + rand(-110, 110) : rand(w * 0.12, w * 0.88),
              y: -140 - i * (h * 0.21),
              vx: rand(-28, 28),
              r: baseR,
              hit: false,
              phase: rand(0, Math.PI * 2),
              puffs: [
                { dx: 0, dy: 2, r: baseR * 1.18, top: false },
                { dx: -baseR * 0.65, dy: 8, r: baseR * 0.88, top: false },
                { dx: baseR * 0.68, dy: 10, r: baseR * 0.9, top: false },
                {
                  dx: -baseR * 0.35,
                  dy: -baseR * 0.36,
                  r: baseR * 0.8,
                  top: true,
                },
                {
                  dx: baseR * 0.32,
                  dy: -baseR * 0.32,
                  r: baseR * 0.78,
                  top: true,
                },
                { dx: 0, dy: -baseR * 0.48, r: baseR * 0.74, top: true },
                { dx: -baseR * 1.05, dy: 14, r: baseR * 0.62, top: false },
                { dx: baseR * 1.05, dy: 14, r: baseR * 0.62, top: false },
              ],
            });
          }
          clouds = [];
          for (let i = 0; i < 22; i++) {
            const vc = new VolumetricCloud(true);
            vc.s *= 1.38 * sc4;
            clouds.push(vc);
          }
          speedLines = [];
          for (let i = 0; i < 48; i++) {
            speedLines.push({
              x: rand(0, w),
              y: rand(0, h),
              len: rand(75, 185),
              spd: rand(520, 980),
              a: rand(0.22, 0.56),
            });
          }
        }
        if (n === 5) {
          if (airplane.a <= 0.1) {
            airplane.x = cx;
            airplane.y = h * 0.86;
            airplane.a = 0;
          }
          airplane.scale = getResponsiveScale();
          orbs = [];
          act5Caught = 0;
          act5Cutscene = 0;
        }
        if (n === 6) {
          const sc6 = getResponsiveScale();
          airplane.x = -42;
          airplane.y = h * 0.28;
          airplane.a = 0;
          airplane.scale = 1.05 * sc6;
          airplane.ang = 0.24;
          airplane.vx = 0;
          airplane.vy = 0;
          airplane.bank = 0;
          airplane.pitch = 0;
          airplane.trailL = [];
          airplane.trailR = [];
          act6Landed = false;
          act6BrushPrev = null;
          shockwaves = [];
          goldenMotes = [];
          grassNodes = [];
          act6Cells = [];
          act6Animals = [];
          act6Cutscene = 0;
          const cols = 12,
            rows = 4;
          const padX = Math.min(36, w * 0.04);
          const colW = (w - padX * 2) / cols;
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const cxCell = padX + (c + 0.5) * colW;
              const topY = act6HillY(cxCell) + 14;
              const botY = h - 14;
              const cyCell = lerp(topY, botY, (r + 0.5) / rows);
              act6Cells.push({ x: cxCell, y: cyCell, hit: false });
            }
          }

          const kinds = [
            "daisy",
            "tulip",
            "poppy",
            "outline_daisy",
            "rosebud",
            "cluster",
          ];
          const palettes = [
            ["#EDA4BD", "#F7CE68", "#DF5645"], // pink daisy
            ["#DDD6FE", "#FDE047", "#A855F7"], // lavender
            ["#93C5FD", "#FEF08A", "#3B82F6"], // sky blue
            ["#FDBA74", "#FEF3C7", "#EA580C"], // soft peach/rosebud
            ["#F87171", "#FDE047", "#991B1B"], // red poppy/cluster
            ["#FBCFE8", "#F7CE68", "#DB2777"], // sakura pink
          ];
          const minSpace = Math.max(54, Math.min(w, h) * 0.095);
          const totalFlora = w < 600 ? 14 : 20;
          let attempts = 0;
          while (grassNodes.length < totalFlora && attempts < 500) {
            attempts++;
            const gx = rand(Math.max(32, w * 0.05), w - Math.max(32, w * 0.05));
            const isFlower = grassNodes.length % 3 === 0;
            const topY = act6HillY(gx) + (isFlower ? 52 : 24);
            const botY = h - 18;
            if (topY >= botY) continue;
            const gy = rand(topY, botY);
            // Hindari area langsung di bawah pesawat
            if (Math.hypot(gx - cx, gy - (act6HillY(cx) + 14)) < 50) continue;
            if (
              grassNodes.some(
                (other) => Math.hypot(other.x - gx, other.y - gy) < minSpace,
              )
            )
              continue;

            const minDimF = Math.min(w, h);
            const floraMul =
              minDimF < 450
                ? 0.64
                : minDimF < 620
                  ? 0.74
                  : minDimF < 820
                    ? 0.88
                    : 1;
            const pal = palettes[grassNodes.length % palettes.length];
            grassNodes.push({
              x: gx,
              y: gy,
              grown: false,
              s: 0,
              h: (isFlower ? rand(20, 28) : rand(13, 20)) * floraMul,
              flip: Math.random() > 0.5 ? 1 : -1,
              phase: rand(0, Math.PI * 2),
              kind: isFlower
                ? kinds[Math.floor(grassNodes.length / 3) % kinds.length]
                : "grass",
              petalCol: pal[0],
              centerCol: pal[1],
              innerDotCol: pal[2],
              flowerScale: rand(0.68, 0.92) * floraMul,
              hasSecondLeaf: Math.random() > 0.35,
              greenCol: ["#4ade80", "#34d399", "#86efac"][
                grassNodes.length % 3
              ],
              stemCol: ["#3A6A37", "#4D8B49", "#2F6B3B"][grassNodes.length % 3],
            });
          }
          grassNodes.sort((a, b) => a.y - b.y);

          // Inisialisasi hewan-hewan Fella's Garden yang berkeliaran di sekitar tanah
          initGardenAnimals(false);

          maskCtx.clearRect(0, 0, w, h);
          act6Rub = 0;
        }
        if (n === 7) {
          bqScale = 0;
          bqAlpha = 0;
          act7BrushPrev = null;
          act7Samples = [];
          act7Orbs = [];
          act7Prog = 0;
          act7ShieldX = cx;
          act7ShieldY = h * 0.44;
          act7Shake = 0;
          act7SpawnTimer = 0.45;
          shockwaves = [];
          stardust = [];
          maskCtx.clearRect(0, 0, w, h);
          act7Rub = 0;
          act7BloomSounded = false;
        }
        if (n === 8) {
          lanterns = [];
          embers = [];
          shockwaves = [];
          act8Count = 0;
          act8Held = null;
          act8Targets = [];
          act8Sparks = [];
          act8Aiming = false;
          act8Recoil = 0;
          act8Intro = 0;
          act8Cutscene = 0;
          const minDim8 = Math.min(w, h);
          const sc8 =
            minDim8 < 450
              ? 0.64
              : minDim8 < 620
                ? 0.74
                : minDim8 < 820
                  ? 0.88
                  : 1;
          const totalTargets = 7;
          for (let i = 0; i < totalTargets; i++) {
            const frac = (i + 0.5) / totalTargets;
            const bx = lerp(w * 0.12, w * 0.88, frac) + rand(-12, 12);
            const by = rand(h < 500 ? h * 0.28 : h * 0.24, h * 0.49);
            act8Targets.push({
              baseX: bx,
              baseY: by,
              x: bx,
              y: -50 - i * 18,
              r: Math.max(18, 24 * sc8),
              s: rand(0.88, 1.12) * sc8,
              phase: rand(0, Math.PI * 2),
              bobAmp: rand(8, 14),
              swayAmp: rand(8, 16),
              lit: false,
            });
          }

          // Pertahankan hewan-hewan taman di Babak 8, dibagi ke sisi kiri & kanan bukit agar tidak melintasi jalur tengah
          if (act6Animals.length === 0) {
            initGardenAnimals(true);
          } else {
            act6Animals.forEach((a, idx) => {
              a.side = a.x < cx ? "left" : "right";
              const [minX, maxX] = getAnimalSideBounds(a.side);
              if (a.x < minX || a.x > maxX) {
                a.x = rand(minX, maxX);
              }
              const isFly = a.type === "butterfly";
              const minY = isFly ? act6HillY(a.x) - 42 : act6HillY(a.x) + 20;
              const maxY = isFly ? act6HillY(a.x) + 46 : h - 22;
              a.y = Math.max(minY, Math.min(maxY, a.y));
              a.tx = rand(minX, maxX);
              const tMinY = isFly ? act6HillY(a.tx) - 42 : act6HillY(a.tx) + 20;
              const tMaxY = isFly ? act6HillY(a.tx) + 46 : h - 22;
              a.ty = rand(tMinY, Math.max(tMinY + 12, tMaxY));
              a.facingLeft = a.tx < a.x;
            });
          }
          // Pastikan taman bunga dari Babak 6 tampil di bukit Babak 8, dan tidak ada bunga di dekat area ketapel
          const slingX = cx,
            slingY = h * 0.8;
          const nearSlingshot = (fx, fy) =>
            Math.hypot(fx - slingX, fy - slingY) < 88 ||
            Math.hypot(fx - slingX, fy - 24 - slingY) < 88;
          if (grassNodes.length > 0) {
            grassNodes = grassNodes.filter(
              (g) => g.kind === "grass" || !nearSlingshot(g.x, g.y),
            );
          }
          if (grassNodes.length === 0) {
            const kinds = [
              "daisy",
              "tulip",
              "poppy",
              "outline_daisy",
              "rosebud",
              "cluster",
            ];
            const palettes = [
              ["#EDA4BD", "#F7CE68", "#DF5645"],
              ["#DDD6FE", "#FDE047", "#A855F7"],
              ["#93C5FD", "#FEF08A", "#3B82F6"],
              ["#FDBA74", "#FEF3C7", "#EA580C"],
              ["#F87171", "#FDE047", "#991B1B"],
              ["#FBCFE8", "#F7CE68", "#DB2777"],
            ];
            const minSpace = Math.max(54, Math.min(w, h) * 0.095);
            const totalFlora = w < 600 ? 14 : 20;
            let attempts = 0;
            while (grassNodes.length < totalFlora && attempts < 500) {
              attempts++;
              const gx = rand(
                Math.max(32, w * 0.05),
                w - Math.max(32, w * 0.05),
              );
              const isFlower = grassNodes.length % 3 === 0;
              const topY = act6HillY(gx) + (isFlower ? 52 : 24);
              const botY = h - 18;
              if (topY >= botY) continue;
              const gy = rand(topY, botY);
              if (isFlower && nearSlingshot(gx, gy)) continue;
              if (
                grassNodes.some(
                  (other) => Math.hypot(other.x - gx, other.y - gy) < minSpace,
                )
              )
                continue;
              const minDimF = Math.min(w, h);
              const floraMul =
                minDimF < 450
                  ? 0.64
                  : minDimF < 620
                    ? 0.74
                    : minDimF < 820
                      ? 0.88
                      : 1;
              const pal = palettes[grassNodes.length % palettes.length];
              grassNodes.push({
                x: gx,
                y: gy,
                grown: true,
                s: 1,
                h: (isFlower ? rand(20, 28) : rand(13, 20)) * floraMul,
                flip: Math.random() > 0.5 ? 1 : -1,
                phase: rand(0, Math.PI * 2),
                kind: isFlower
                  ? kinds[Math.floor(grassNodes.length / 3) % kinds.length]
                  : "grass",
                petalCol: pal[0],
                centerCol: pal[1],
                innerDotCol: pal[2],
                flowerScale: rand(0.68, 0.92) * floraMul,
                hasSecondLeaf: Math.random() > 0.35,
                greenCol: ["#4ade80", "#34d399", "#86efac"][
                  grassNodes.length % 3
                ],
                stemCol: ["#3A6A37", "#4D8B49", "#2F6B3B"][
                  grassNodes.length % 3
                ],
              });
            }
            grassNodes.sort((a, b) => a.y - b.y);
          } else {
            grassNodes.forEach((g) => {
              g.grown = true;
              g.s = 1;
            });
          }
        }
        if (n === 9) {
          petals = [];
          act9Trail = [];
          act9Bloom = 0;
          act9Vortex = 0;
          act9Dir = 1;
          act9SwirlR = Math.min(w, h) * 0.36;
          act9Tight = 0;
          act9Cutscene = 0;
          stardust = [];
          const vx = cx,
            vy = h * 0.56;
          for (let i = 0; i < 24; i++) {
            let px = rand(w * 0.14, w * 0.86);
            let py = rand(h * 0.24, h * 0.82);
            if (Math.hypot(px - vx, py - vy) < 105) {
              const a = rand(0, Math.PI * 2);
              px = vx + Math.cos(a) * rand(120, Math.min(w * 0.42, 260));
              py = vy + Math.sin(a) * rand(90, h * 0.28);
            }
            let p = new FloatingPetal(px, py);
            p.vx = rand(-18, 18);
            p.vy = rand(-14, 14);
            p.s = rand(5.5, 9.5);
            p.isFlower = i % 3 === 0;
            p.a = rand(0.65, 0.95);
            p.gathered = false;
            p.orbitR = rand(16, 58);
            p.ang = rand(0, Math.PI * 2);
            p.spd = rand(1.1, 2.0);
            petals.push(p);
          }
          act9Vortex = 0;
          act9Dir = 1;
        }
        if (n === 10) {
          togas = [];
          fireworks = [];
          act10FrameProg = 0;
          act10PopupProg = 0;
          act10PopupSounded = false;
          act10CheerProg = 0;
          act10CheerBurst = false;
          act10FlashAlpha = 0;
          act10PhotoCaptured = false;
          act10PhotoClosed = false;
          act10PhotoDisplayProg = 0;
          requestPhotoCapture = false;
          act10FrameNodes = [];
          act10BgStars = [];
          act10Bokeh = [];
          for (let i = 0; i < 65; i++) {
            act10BgStars.push({
              x: rand(0.03, 0.97) * w,
              y: rand(0.04, 0.88) * h,
              r: rand(0.6, 1.8),
              phase: rand(0, Math.PI * 2),
              spd: rand(1.4, 3.4),
              warm: Math.random() < 0.5,
            });
          }
          const bokehCols = [
            "254, 243, 199",
            "255, 228, 230",
            "253, 230, 138",
            "226, 232, 240",
          ];
          for (let i = 0; i < 16; i++) {
            act10Bokeh.push({
              x: rand(0.06, 0.94) * w,
              y: rand(0.1, 0.92) * h,
              r: rand(16, 42),
              vx: rand(-7, 7),
              vy: rand(-12, -4),
              phase: rand(0, Math.PI * 2),
              col: bokehCols[i % bokehCols.length],
              a: rand(0.035, 0.08),
            });
          }
          const { bx, by } = getBouquetLayout(false);
          petals = [];
          for (let i = 0; i < 28; i++) {
            const a = (i / 28) * Math.PI * 2 + rand(-0.15, 0.15);
            const spd = rand(110, 260);
            const p = new FloatingPetal(bx, by);
            p.vx = Math.cos(a) * spd;
            p.vy = Math.sin(a) * spd * 0.75 - 40;
            p.s = rand(5, 9);
            p.a = 0.95;
            petals.push(p);
          }
          stardust = [];
          for (let i = 0; i < 32; i++) {
            const a = rand(0, Math.PI * 2);
            const spd = rand(80, 240);
            stardust.push({
              x: bx,
              y: by,
              vx: Math.cos(a) * spd,
              vy: Math.sin(a) * spd,
              a: 1,
              s: rand(1.4, 3),
            });
          }
          const palettes = [
            ["#ffe4e6", "#fda4af", "#be123c"],
            ["#fffbeb", "#fef3c7", "#d97706"],
            ["#fffcf2", "#f5ebe0", "#c9ada7"],
          ];
          const sideOffsets = [0, 0.085, 0.175, 0.5, 0.825, 0.915];
          let nodeIdx = 0;
          for (let side = 0; side < 4; side++) {
            sideOffsets.forEach((off) => {
              const u = side + off;
              const isCorner = off === 0;
              const isFlank = off === 0.085 || off === 0.915;
              const isMid = off === 0.5;
              act10FrameNodes.push({
                u,
                isCorner,
                isMid,
                r: isCorner
                  ? rand(17, 20)
                  : isFlank
                    ? rand(11, 13.5)
                    : isMid
                      ? rand(9, 11)
                      : rand(7.5, 9.5),
                rot: rand(-0.4, 0.4),
                leafAng: rand(-0.45, 0.45),
                pal: palettes[nodeIdx % palettes.length],
                bloom: 0,
              });
              nodeIdx++;
            });
          }
        }
      }

      function drawSpeechBubble(targetCtx, x, y, text, alpha = 1) {
        if (alpha <= 0.01) return;
        targetCtx.save();
        targetCtx.globalAlpha = alpha;
        targetCtx.font = "500 13px 'Inter', sans-serif";
        const tw = targetCtx.measureText(text).width;
        const bw = tw + 24;
        const bh = 30;
        const bx = Math.max(bw * 0.5 + 12, Math.min(w - bw * 0.5 - 12, x));
        targetCtx.fillStyle = "rgba(255, 251, 235, 0.96)";
        targetCtx.strokeStyle = "rgba(253, 224, 71, 0.65)";
        targetCtx.lineWidth = 1.2;
        targetCtx.beginPath();
        targetCtx.roundRect(bx - bw * 0.5, y - bh, bw, bh, 12);
        targetCtx.fill();
        targetCtx.stroke();
        targetCtx.beginPath();
        targetCtx.moveTo(bx - 5, y - 1);
        targetCtx.lineTo(bx + 2, y + 7);
        targetCtx.lineTo(bx + 6, y - 1);
        targetCtx.closePath();
        targetCtx.fill();
        targetCtx.fillStyle = "#1e293b";
        targetCtx.textAlign = "center";
        targetCtx.textBaseline = "middle";
        targetCtx.fillText(text, bx, y - bh * 0.5);
        targetCtx.restore();
      }

      function drawSideAirplane(
        targetCtx,
        x,
        y,
        ang = -0.06,
        scale = 1,
        alpha = 1,
      ) {
        if (alpha <= 0.01) return;
        targetCtx.save();
        targetCtx.globalAlpha = alpha;
        targetCtx.translate(x, y);
        targetCtx.rotate(ang);
        targetCtx.scale(scale, scale);

        targetCtx.shadowColor = "rgba(254, 240, 138, 0.42)";
        targetCtx.shadowBlur = 8;

        // Sayap atas (terang)
        targetCtx.fillStyle = "#f8fafc";
        targetCtx.beginPath();
        targetCtx.moveTo(-11, -5);
        targetCtx.lineTo(12, 0);
        targetCtx.lineTo(-9, 0.5);
        targetCtx.closePath();
        targetCtx.fill();

        // Lipatan tengah / badan pesawat (bayangan lembut)
        targetCtx.shadowBlur = 0;
        targetCtx.fillStyle = "#cbd5e1";
        targetCtx.beginPath();
        targetCtx.moveTo(-9, 0.5);
        targetCtx.lineTo(12, 0);
        targetCtx.lineTo(-7, 4.5);
        targetCtx.closePath();
        targetCtx.fill();

        // Garis lipatan & tepi halus
        targetCtx.strokeStyle = "rgba(254, 240, 138, 0.6)";
        targetCtx.lineWidth = 0.85;
        targetCtx.beginPath();
        targetCtx.moveTo(-11, -5);
        targetCtx.lineTo(12, 0);
        targetCtx.lineTo(-7, 4.5);
        targetCtx.moveTo(-9, 0.5);
        targetCtx.lineTo(12, 0);
        targetCtx.stroke();

        targetCtx.restore();
      }

      function drawTraveler(targetCtx, wx, wy, opts = {}) {
        const {
          stride = 0,
          liftBack = 0,
          liftFront = 0,
          lean = 0,
          walkAmp = 0,
          armRaise = 0,
          crouch = 0,
          hasSatchel = true,
          hasLantern = false,
          hasUmbrella = false,
          lanternSwing = 0,
          alpha = 1,
          shadowAlpha = 0.42,
          scale = 1.48,
          facing = 1,
        } = opts;
        if (alpha <= 0.01) return;

        targetCtx.save();
        targetCtx.globalAlpha = alpha;
        targetCtx.translate(wx, wy + 18);
        targetCtx.scale(scale * (facing < 0 ? -1 : 1), scale);
        targetCtx.translate(-wx, -(wy + 18));

        // Bayangan lembut di bawah kaki
        targetCtx.fillStyle = `rgba(2, 6, 23, ${shadowAlpha})`;
        targetCtx.beginPath();
        targetCtx.ellipse(wx, wy + 19, 14, 4.5, 0, 0, Math.PI * 2);
        targetCtx.fill();

        targetCtx.save();
        targetCtx.translate(wx, wy + 8);
        targetCtx.rotate(lean);
        targetCtx.translate(-wx, -(wy + 8));

        const hipDrop = crouch * 8.5;
        const kneeOut = crouch * 5.5;

        // Kaki belakang ramping, kaus kaki putih pendek, & sepatu Mary-Jane
        const bxFoot = wx - 1.5 - stride * 7.0;
        const byFoot = wy + 18 - liftBack;
        const bKneeX = (wx - 1.5 + bxFoot) * 0.5 + 1.2 + kneeOut;
        const bKneeY = (wy + 7 + hipDrop + byFoot) * 0.5 - crouch * 1.5;
        targetCtx.strokeStyle = "#f3c6a8";
        targetCtx.lineWidth = 2.2;
        targetCtx.lineCap = "round";
        targetCtx.lineJoin = "round";
        targetCtx.beginPath();
        targetCtx.moveTo(wx - 1.5, wy + 7 + hipDrop);
        targetCtx.lineTo(bKneeX, bKneeY);
        targetCtx.lineTo(bxFoot, byFoot);
        targetCtx.stroke();
        // Kaus kaki belakang
        targetCtx.strokeStyle = "#e2e8f0";
        targetCtx.lineWidth = 2.4;
        targetCtx.beginPath();
        targetCtx.moveTo(
          lerp(bKneeX, bxFoot, 0.55),
          lerp(bKneeY, byFoot, 0.55),
        );
        targetCtx.lineTo(bxFoot, byFoot);
        targetCtx.stroke();
        // Sepatu belakang
        targetCtx.fillStyle = "#3b1229";
        targetCtx.beginPath();
        targetCtx.ellipse(
          bxFoot + 1.5,
          byFoot + 0.5,
          3.6,
          1.7,
          0,
          0,
          Math.PI * 2,
        );
        targetCtx.fill();

        // Kaki depan ramping, kaus kaki putih pendek, & sepatu Mary-Jane
        const fxFoot = wx + 1.8 + stride * 7.0;
        const fyFoot = wy + 18 - liftFront;
        const fKneeX = (wx + 1.8 + fxFoot) * 0.5 + 1.2 + kneeOut;
        const fKneeY = (wy + 7 + hipDrop + fyFoot) * 0.5 - crouch * 1.5;
        targetCtx.strokeStyle = "#fde6d2";
        targetCtx.lineWidth = 2.2;
        targetCtx.beginPath();
        targetCtx.moveTo(wx + 1.8, wy + 7 + hipDrop);
        targetCtx.lineTo(fKneeX, fKneeY);
        targetCtx.lineTo(fxFoot, fyFoot);
        targetCtx.stroke();
        // Kaus kaki depan
        targetCtx.strokeStyle = "#ffffff";
        targetCtx.lineWidth = 2.4;
        targetCtx.beginPath();
        targetCtx.moveTo(
          lerp(fKneeX, fxFoot, 0.55),
          lerp(fKneeY, fyFoot, 0.55),
        );
        targetCtx.lineTo(fxFoot, fyFoot);
        targetCtx.stroke();
        // Sepatu depan + gesper emas mungil
        targetCtx.fillStyle = "#4c1d36";
        targetCtx.beginPath();
        targetCtx.ellipse(
          fxFoot + 1.5,
          fyFoot + 0.5,
          3.6,
          1.7,
          0,
          0,
          Math.PI * 2,
        );
        targetCtx.fill();
        targetCtx.fillStyle = "#fbbf24";
        targetCtx.beginPath();
        targetCtx.arc(fxFoot + 1.8, fyFoot - 0.2, 0.55, 0, Math.PI * 2);
        targetCtx.fill();

        targetCtx.translate(0, hipDrop);

        // 1. Lapisan rambut belakang dasar & tas ransel
        const hairWave = Math.sin(totalTime * 5.2) * (0.9 + 1.6 * walkAmp);
        targetCtx.fillStyle = "#23120b";
        targetCtx.beginPath();
        targetCtx.arc(wx + 0.5, wy - 18.5, 5.8, 0, Math.PI * 2);
        targetCtx.fill();

        if (hasSatchel) {
          targetCtx.fillStyle = "#92400e";
          targetCtx.strokeStyle = "rgba(251, 191, 36, 0.45)";
          targetCtx.lineWidth = 0.9;
          targetCtx.beginPath();
          targetCtx.roundRect(wx - 8.8, wy - 6.5, 4.5, 8.8, 2.2);
          targetCtx.fill();
          targetCtx.stroke();
        }

        // 2. Payung anggun di tangan kiri (khusus Babak 1, puncak kubah pas dengan ujung & tulang payung)
        if (hasUmbrella) {
          targetCtx.save();
          const ux = wx - 2.2;
          const uy = wy - 27.0;
          const uTilt = -0.2;
          targetCtx.translate(ux, uy);
          targetCtx.rotate(uTilt);

          // Batang payung & gagang lengkung J-handle
          targetCtx.strokeStyle = "#b45309";
          targetCtx.lineWidth = 1.1;
          targetCtx.lineCap = "round";
          targetCtx.beginPath();
          targetCtx.moveTo(0, -10.5);
          targetCtx.lineTo(0, 19.0);
          targetCtx.arc(-1.7, 19.0, 1.7, 0, Math.PI, false);
          targetCtx.stroke();

          // Bagian dalam kubah payung (bayangan 3D)
          targetCtx.fillStyle = "rgba(131, 24, 67, 0.85)";
          targetCtx.beginPath();
          targetCtx.moveTo(-14.5, -1.2);
          targetCtx.quadraticCurveTo(0, -19.5, 14.5, -1.2);
          targetCtx.quadraticCurveTo(0, -3.2, -14.5, -1.2);
          targetCtx.closePath();
          targetCtx.fill();

          // Kubah luar payung scalloped (puncak tepat di y = -10.4)
          const umbG = targetCtx.createLinearGradient(0, -11, 0, 0);
          umbG.addColorStop(0, "#fff1f2");
          umbG.addColorStop(0.5, "#f472b6");
          umbG.addColorStop(1, "#db2777");
          targetCtx.fillStyle = umbG;
          targetCtx.beginPath();
          targetCtx.moveTo(-14.5, -1.2);
          targetCtx.quadraticCurveTo(0, -19.5, 14.5, -1.2);
          targetCtx.quadraticCurveTo(9.6, -3.2, 4.8, -1.0);
          targetCtx.quadraticCurveTo(0, -3.2, -4.8, -1.0);
          targetCtx.quadraticCurveTo(-9.6, -3.2, -14.5, -1.2);
          targetCtx.closePath();
          targetCtx.fill();

          // Tulang rusuk payung menyambung tepat dari puncak kubah (0, -10.4)
          targetCtx.strokeStyle = "rgba(255, 241, 242, 0.6)";
          targetCtx.lineWidth = 0.7;
          targetCtx.beginPath();
          targetCtx.moveTo(0, -10.4);
          targetCtx.quadraticCurveTo(-5.0, -6.5, -4.8, -1.0);
          targetCtx.moveTo(0, -10.4);
          targetCtx.quadraticCurveTo(5.0, -6.5, 4.8, -1.0);
          targetCtx.stroke();

          // Ujung mahkota emas tepat di puncak atas payung
          targetCtx.fillStyle = "#fbbf24";
          targetCtx.beginPath();
          targetCtx.arc(0, -10.9, 0.95, 0, Math.PI * 2);
          targetCtx.fill();
          targetCtx.restore();
        }

        // 3. Ekor pita syal berkibar lembut di belakang bahu (di bawah rambut belakang agar tidak memotong rambut)
        const scarfWave = Math.sin(totalTime * 6.5) * (1.2 + 2.4 * walkAmp);
        const scarfTailG = targetCtx.createLinearGradient(
          wx - 3,
          wy - 11,
          wx - 16,
          wy - 4 + scarfWave,
        );
        scarfTailG.addColorStop(0, "#d97706");
        scarfTailG.addColorStop(0.5, "#f59e0b");
        scarfTailG.addColorStop(1, "#fbbf24");
        targetCtx.fillStyle = scarfTailG;
        targetCtx.beginPath();
        targetCtx.moveTo(wx - 3.0, wy - 10.8);
        targetCtx.bezierCurveTo(
          wx - 8.0,
          wy - 11.0 + scarfWave * 0.25,
          wx - 12.2,
          wy - 8.8 + scarfWave * 0.65,
          wx - 15.8 - walkAmp * 1.4,
          wy - 6.2 + scarfWave,
        );
        targetCtx.lineTo(wx - 14.8 - walkAmp * 1.4, wy - 4.0 + scarfWave);
        targetCtx.bezierCurveTo(
          wx - 11.2,
          wy - 6.2 + scarfWave * 0.65,
          wx - 7.2,
          wy - 8.4 + scarfWave * 0.25,
          wx - 2.6,
          wy - 8.8,
        );
        targetCtx.closePath();
        targetCtx.fill();

        // Rumbai halus di ujung ekor syal
        targetCtx.strokeStyle = "#fef08a";
        targetCtx.lineWidth = 0.6;
        targetCtx.beginPath();
        for (let tf = 0; tf < 3; tf++) {
          const fy0 = lerp(wy - 6.0 + scarfWave, wy - 4.2 + scarfWave, tf / 2);
          const fx0 = lerp(
            wx - 15.7 - walkAmp * 1.4,
            wx - 14.9 - walkAmp * 1.4,
            tf / 2,
          );
          targetCtx.moveTo(fx0, fy0);
          targetCtx.lineTo(fx0 - 1.4, fy0 + 0.45);
        }
        targetCtx.stroke();

        // 4. Gaun coat A-line anggun menyatu (rose-berry dengan kerah krem & pita pinggang)
        const dressG = targetCtx.createLinearGradient(
          wx,
          wy - 10.5,
          wx,
          wy + 11,
        );
        dressG.addColorStop(0, "#e11d48");
        dressG.addColorStop(0.42, "#be185d");
        dressG.addColorStop(1, "#701a3c");
        targetCtx.fillStyle = dressG;
        targetCtx.beginPath();
        targetCtx.moveTo(wx - 3.0, wy - 10.2);
        targetCtx.lineTo(wx + 3.1, wy - 10.2);
        targetCtx.quadraticCurveTo(wx + 3.6, wy - 6.0, wx + 3.2, wy - 3.0);
        targetCtx.quadraticCurveTo(
          wx + 5.2,
          wy + 3.2,
          wx + 7.6 + walkAmp * 0.9,
          wy + 9.8,
        );
        targetCtx.quadraticCurveTo(
          wx,
          wy + 11.3,
          wx - 7.6 - walkAmp * 1.1,
          wy + 9.8,
        );
        targetCtx.quadraticCurveTo(wx - 5.2, wy + 3.2, wx - 3.3, wy - 3.0);
        targetCtx.quadraticCurveTo(wx - 3.4, wy - 6.0, wx - 3.0, wy - 10.2);
        targetCtx.closePath();
        targetCtx.fill();

        // Lipatan rok halus, renda bawah krem, & pita pinggang rose-gold lembut
        targetCtx.strokeStyle = "rgba(80, 7, 36, 0.24)";
        targetCtx.lineWidth = 0.65;
        targetCtx.beginPath();
        targetCtx.moveTo(wx - 1.0, wy - 2.0);
        targetCtx.lineTo(wx - 2.3 - walkAmp * 0.3, wy + 9.8);
        targetCtx.moveTo(wx + 1.2, wy - 2.0);
        targetCtx.lineTo(wx + 2.5 + walkAmp * 0.3, wy + 9.8);
        targetCtx.stroke();

        targetCtx.strokeStyle = "rgba(253, 242, 248, 0.85)";
        targetCtx.lineWidth = 0.85;
        targetCtx.beginPath();
        targetCtx.moveTo(wx - 7.2 - walkAmp * 1.0, wy + 9.5);
        targetCtx.quadraticCurveTo(
          wx,
          wy + 10.9,
          wx + 7.2 + walkAmp * 0.8,
          wy + 9.5,
        );
        targetCtx.stroke();

        targetCtx.fillStyle = "#fbcfe8";
        targetCtx.beginPath();
        targetCtx.roundRect(wx - 3.4, wy - 3.3, 6.8, 1.05, 0.52);
        targetCtx.fill();

        // 5. Leher & lilitan syal hangat di kerah
        targetCtx.fillStyle = "#f8cbb0";
        targetCtx.fillRect(wx - 0.8, wy - 14.3, 2.1, 3.6);

        const neckScarfG = targetCtx.createLinearGradient(
          wx - 3.8,
          wy - 11.8,
          wx + 4.0,
          wy - 9.0,
        );
        neckScarfG.addColorStop(0, "#f59e0b");
        neckScarfG.addColorStop(0.55, "#fbbf24");
        neckScarfG.addColorStop(1, "#d97706");
        targetCtx.fillStyle = neckScarfG;
        targetCtx.beginPath();
        targetCtx.roundRect(wx - 3.5, wy - 11.6, 7.3, 2.3, 1.15);
        targetCtx.fill();

        // 6. Wajah wanita muda yang lembut, proporsional, & anggun
        targetCtx.fillStyle = "#fde6d2";
        targetCtx.beginPath();
        targetCtx.moveTo(wx - 2.2, wy - 18.8);
        targetCtx.quadraticCurveTo(wx - 2.0, wy - 23.4, wx + 1.8, wy - 23.2);
        targetCtx.quadraticCurveTo(wx + 5.1, wy - 22.5, wx + 5.2, wy - 18.3);
        // Hidung mungil lembut
        targetCtx.quadraticCurveTo(wx + 6.0, wy - 17.3, wx + 5.2, wy - 16.6);
        // Pipi & dagu bulat manis menuju rahang
        targetCtx.quadraticCurveTo(wx + 5.1, wy - 13.7, wx + 2.0, wy - 13.4);
        targetCtx.quadraticCurveTo(wx - 1.4, wy - 13.5, wx - 2.2, wy - 18.8);
        targetCtx.closePath();
        targetCtx.fill();

        // Rona pipi merona lembut
        targetCtx.fillStyle = "rgba(251, 113, 133, 0.28)";
        targetCtx.beginPath();
        targetCtx.ellipse(wx + 2.9, wy - 16.1, 1.25, 0.72, 0, 0, Math.PI * 2);
        targetCtx.fill();

        // Mata bersih & bercahaya (sklera lembut, iris cokelat amber, & kilau putih)
        targetCtx.fillStyle = "#fffaf5";
        targetCtx.beginPath();
        targetCtx.ellipse(wx + 3.45, wy - 17.65, 0.95, 1.12, 0, 0, Math.PI * 2);
        targetCtx.fill();

        targetCtx.fillStyle = "#2b1810";
        targetCtx.beginPath();
        targetCtx.ellipse(wx + 3.6, wy - 17.65, 0.72, 1.05, 0, 0, Math.PI * 2);
        targetCtx.fill();

        targetCtx.fillStyle = "#d97706";
        targetCtx.beginPath();
        targetCtx.arc(wx + 3.65, wy - 17.25, 0.36, 0, Math.PI * 2);
        targetCtx.fill();

        targetCtx.fillStyle = "#ffffff";
        targetCtx.beginPath();
        targetCtx.arc(wx + 3.82, wy - 18.02, 0.36, 0, Math.PI * 2);
        targetCtx.arc(wx + 3.38, wy - 17.32, 0.16, 0, Math.PI * 2);
        targetCtx.fill();

        // Garis bulu mata atas tipis lentik (tepat di kelopak mata)
        targetCtx.strokeStyle = "#3b2219";
        targetCtx.lineWidth = 0.42;
        targetCtx.beginPath();
        targetCtx.moveTo(wx + 2.45, wy - 18.35);
        targetCtx.quadraticCurveTo(
          wx + 3.45,
          wy - 18.85,
          wx + 4.35,
          wy - 18.45,
        );
        targetCtx.stroke();

        // Alis sangat tipis, ramping, & lembut (tidak tebal)
        targetCtx.strokeStyle = "rgba(92, 54, 36, 0.58)";
        targetCtx.lineWidth = 0.28;
        targetCtx.beginPath();
        targetCtx.moveTo(wx + 2.85, wy - 19.45);
        targetCtx.quadraticCurveTo(wx + 3.6, wy - 19.72, wx + 4.25, wy - 19.42);
        targetCtx.stroke();

        // Senyum tipis manis natural
        targetCtx.strokeStyle = "rgba(219, 39, 119, 0.65)";
        targetCtx.lineWidth = 0.38;
        targetCtx.beginPath();
        targetCtx.arc(wx + 4.05, wy - 15.55, 0.58, 0.18, Math.PI * 0.62);
        targetCtx.stroke();

        // 7. Rambut panjang bervolume alami di atas kepala & bahu + poni menyamping lembut
        const hairG = targetCtx.createLinearGradient(
          wx - 8,
          wy - 25,
          wx + 5,
          wy - 1,
        );
        hairG.addColorStop(0, "#5c3828");
        hairG.addColorStop(0.5, "#3b2217");
        hairG.addColorStop(1, "#23120b");
        targetCtx.fillStyle = hairG;
        targetCtx.beginPath();
        // Poni depan miring lembut tanpa menutupi alis
        targetCtx.moveTo(wx + 5.3, wy - 19.8);
        targetCtx.quadraticCurveTo(wx + 5.5, wy - 23.4, wx + 1.4, wy - 24.5);
        targetCtx.quadraticCurveTo(wx - 4.2, wy - 24.8, wx - 6.4, wy - 19.8);
        // Rambut panjang mengalir mulus melewati belakang bahu hingga punggung
        targetCtx.bezierCurveTo(
          wx - 8.0,
          wy - 14.0,
          wx - 9.4 - walkAmp * 1.0,
          wy - 7.8 + hairWave * 0.4,
          wx - 7.0 - walkAmp * 0.9,
          wy - 2.4 + hairWave,
        );
        targetCtx.quadraticCurveTo(
          wx - 4.7 - walkAmp * 0.5,
          wy - 1.2 + hairWave,
          wx - 3.2 - walkAmp * 0.2,
          wy - 3.8 + hairWave * 0.5,
        );
        targetCtx.bezierCurveTo(
          wx - 1.7,
          wy - 7.6,
          wx - 1.0,
          wy - 12.0,
          wx - 0.3,
          wy - 14.8,
        );
        // Anak rambut samping lembut membingkai pipi menuju poni
        targetCtx.quadraticCurveTo(wx + 0.1, wy - 17.6, wx + 1.3, wy - 19.8);
        targetCtx.quadraticCurveTo(wx + 3.3, wy - 20.8, wx + 5.3, wy - 19.8);
        targetCtx.closePath();
        targetCtx.fill();

        // Kilau rambut halus & jepit bunga sakura mungil
        targetCtx.strokeStyle = "rgba(255, 241, 224, 0.24)";
        targetCtx.lineWidth = 0.85;
        targetCtx.beginPath();
        targetCtx.arc(wx + 0.1, wy - 19.9, 3.7, Math.PI * 1.14, Math.PI * 1.78);
        targetCtx.stroke();

        const hx = wx - 1.9,
          hy = wy - 18.8;
        targetCtx.fillStyle = "#fbcfe8";
        for (let p = 0; p < 5; p++) {
          const pa = (p * Math.PI * 2) / 5;
          targetCtx.beginPath();
          targetCtx.arc(
            hx + Math.cos(pa) * 1.02,
            hy + Math.sin(pa) * 1.02,
            0.74,
            0,
            Math.PI * 2,
          );
          targetCtx.fill();
        }
        targetCtx.fillStyle = "#fde047";
        targetCtx.beginPath();
        targetCtx.arc(hx, hy, 0.54, 0, Math.PI * 2);
        targetCtx.fill();

        // 8. Lengan coat rose-berry anggun dengan manset krem & tangan mungil
        const handX = wx + 10.6 + armRaise * 3.8;
        const handY = wy - 5.4 - armRaise * 8.5;
        const elbowX = (wx + 1.8 + handX) * 0.5 - 0.5;
        const elbowY = (wy - 8.4 + handY) * 0.5 + 1.1;
        targetCtx.strokeStyle = "#be185d";
        targetCtx.lineWidth = 2.1;
        targetCtx.beginPath();
        targetCtx.moveTo(wx + 1.6, wy - 8.4);
        targetCtx.quadraticCurveTo(elbowX, elbowY, handX - 0.6, handY - 0.1);
        targetCtx.stroke();
        // Manset krem di pergelangan tangan
        targetCtx.strokeStyle = "#fdf2f8";
        targetCtx.lineWidth = 2.25;
        targetCtx.beginPath();
        targetCtx.moveTo(handX - 1.2, handY - 0.25);
        targetCtx.lineTo(handX - 0.4, handY - 0.05);
        targetCtx.stroke();
        // Tangan mungil
        targetCtx.fillStyle = "#fde6d2";
        targetCtx.beginPath();
        targetCtx.arc(handX + 0.3, handY, 1.25, 0, Math.PI * 2);
        targetCtx.fill();

        // 9. Lentera gantung kecil + pendar cahaya yang selalu tepat berpusat di titik lentera (lx, ly)
        if (hasLantern) {
          const lx = handX + 5.5 + Math.sin(lanternSwing) * 3.5;
          const ly = handY + 4 + Math.cos(lanternSwing) * 2;

          // Aura cahaya hangat tepat di pusat lentera (lx, ly)
          const lg = targetCtx.createRadialGradient(lx, ly, 1.2, lx, ly, 42);
          lg.addColorStop(0, "rgba(255, 251, 235, 0.92)");
          lg.addColorStop(0.28, "rgba(254, 240, 138, 0.48)");
          lg.addColorStop(0.65, "rgba(251, 191, 36, 0.14)");
          lg.addColorStop(1, "transparent");
          targetCtx.fillStyle = lg;
          targetCtx.beginPath();
          targetCtx.arc(lx, ly, 42, 0, Math.PI * 2);
          targetCtx.fill();

          targetCtx.strokeStyle = "rgba(253, 230, 138, 0.85)";
          targetCtx.lineWidth = 1.15;
          targetCtx.beginPath();
          targetCtx.moveTo(handX, handY);
          targetCtx.lineTo(lx, ly - 5);
          targetCtx.stroke();

          targetCtx.fillStyle = "#d97706";
          targetCtx.beginPath();
          targetCtx.moveTo(lx - 4.4, ly - 4);
          targetCtx.lineTo(lx, ly - 6.5);
          targetCtx.lineTo(lx + 4.4, ly - 4);
          targetCtx.closePath();
          targetCtx.fill();

          targetCtx.fillStyle = "rgba(254, 240, 138, 0.42)";
          targetCtx.strokeStyle = "#fde047";
          targetCtx.lineWidth = 1.2;
          targetCtx.beginPath();
          targetCtx.roundRect(lx - 3.4, ly - 4, 6.8, 8.2, 1.5);
          targetCtx.fill();
          targetCtx.stroke();

          targetCtx.fillStyle = "#fffbeb";
          targetCtx.beginPath();
          targetCtx.arc(lx, ly, 2.3, 0, Math.PI * 2);
          targetCtx.fill();
        }

        targetCtx.restore();
        targetCtx.restore();
      }

      function runAct1(dt) {
        const roadTop = h * 0.64;
        const roadBot = h * 0.88;
        const targetDist = 2600;
        const baseWalkerX = Math.max(76, w * 0.18);
        const destX = cx + Math.max(0, targetDist - act1Dist);
        const destY = (roadTop + roadBot) * 0.52;
        const walking = input.isDown && !isTransitioning && act1Cutscene === 0;

        if (act1Cutscene > 0) {
          if (!isTransitioning) act1Cutscene += dt;
          const stopX = destX - 36;
          const dToStop = Math.hypot(
            stopX - act1WalkerX,
            destY + 4 - act1WalkerY,
          );
          if (dToStop > 2.5 && act1Cutscene < 2.6) {
            const stepSpd = Math.max(95, (stopX - baseWalkerX) / 1.75);
            const moveAmt = Math.min(dToStop, stepSpd * dt);
            const dx = stopX - act1WalkerX;
            const dy = destY + 4 - act1WalkerY;
            act1WalkerX += (dx / dToStop) * moveAmt;
            act1WalkerY += (dy / dToStop) * moveAmt;
            act1WalkSpeed = stepSpd;
          } else {
            act1WalkSpeed = lerp(act1WalkSpeed, 0, dt * 10);
          }

          // Hujan perlahan berhenti secara dramatis (4.8s - 7.1s)
          if (act1Cutscene >= 4.8 && act1Cutscene - dt < 4.8) {
            SFX.swellPad(0.32);
          }
          if (act1Cutscene >= 4.8) {
            rainOpacity = Math.max(0, 1 - (act1Cutscene - 4.8) / 2.3);
          }

          // Menyalakan lentera pada 11.8s
          if (act1Cutscene >= 11.8 && !act1CutsceneLit) {
            act1CutsceneLit = true;
            SFX.paperBurn();
            SFX.orbCatch(5);
            ripples.push({ x: destX, y: destY + 6, rx: 10, spd: 65, a: 0.9 });
            for (let k = 0; k < 22; k++) {
              const ang = rand(0, Math.PI * 2);
              const spd = rand(24, 72);
              goldenMotes.push({
                x: destX,
                y: destY - 12,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd - 12,
                a: 1,
                s: rand(1.4, 2.8),
              });
            }
          }
        } else {
          act1SlowTimer = Math.max(0, act1SlowTimer - dt);
          const maxSpd = act1SlowTimer > 0 ? 78 : 210;
          act1WalkSpeed = lerp(
            act1WalkSpeed,
            walking ? maxSpd : 0,
            dt * (walking ? 5.5 : 7),
          );

          if (!isTransitioning) {
            act1Dist = Math.min(targetDist, act1Dist + act1WalkSpeed * dt);
            if (input.isDown) {
              const targetY = Math.max(
                roadTop + 18,
                Math.min(roadBot - 18, input.y),
              );
              act1WalkerY = lerp(act1WalkerY, targetY, dt * 8);
            }
            if (walking && Math.random() < 0.14) {
              goldenMotes.push({
                x: act1WalkerX - 6,
                y: act1WalkerY + 4,
                vx: -act1WalkSpeed * 0.45 + rand(-12, 12),
                vy: rand(-26, -8),
                a: 0.72,
                s: rand(1.1, 2.0),
              });
            }
          } else {
            rainOpacity = 0;
          }
        }

        const prog = Math.min(1, act1Dist / targetDist);
        if (prog >= 1 && act1Cutscene === 0 && !isTransitioning) {
          act1Cutscene = 0.01;
          uiHint.classList.remove("visible");
        }
        const roadScrollSpeed = act1Cutscene > 0 ? 0 : act1WalkSpeed;
        act1WalkPhase += act1WalkSpeed * 0.042 * dt;
        const walkAmp = Math.min(1, act1WalkSpeed / 85);
        const stepBob = Math.abs(Math.sin(act1WalkPhase)) * 4.2 * walkAmp;

        // Zoom-in dramatis ke karakter & lentera saat transisi ke Babak 2
        const zoomT =
          act1Cutscene > 11.8 ? Math.min(1, (act1Cutscene - 11.8) / 2.2) : 0;
        const zoomE =
          zoomT < 0.5 ? 2 * zoomT * zoomT : 1 - Math.pow(-2 * zoomT + 2, 2) / 2;
        const camZoom = lerp(1, 2.6, zoomE);
        const sceneFade = isTransitioning ? Math.max(0, 1 - transProg) : 1;

        ctx.save();
        if (camZoom > 1.001) {
          const focusX = destX - 18;
          const focusY = destY - 10;
          ctx.translate(lerp(focusX, cx, zoomE), lerp(focusY, h * 0.56, zoomE));
          ctx.scale(camZoom, camZoom);
          ctx.translate(-focusX, -focusY);
        }

        // Latar pepohonan jauh (parallax pelan) di atas tepi jalan
        ctx.save();
        ctx.globalAlpha = 0.55 * sceneFade;
        const treeSpan = 160;
        const treeShift = (act1Dist * 0.25) % treeSpan;
        ctx.fillStyle = "rgba(8, 13, 28, 0.9)";
        for (let tx = -treeSpan; tx < w + treeSpan; tx += treeSpan) {
          const px = tx - treeShift;
          ctx.beginPath();
          ctx.moveTo(px, roadTop);
          ctx.quadraticCurveTo(px + 28, roadTop - 52, px + 58, roadTop - 22);
          ctx.quadraticCurveTo(px + 92, roadTop - 68, px + 130, roadTop - 16);
          ctx.quadraticCurveTo(px + 148, roadTop - 36, px + treeSpan, roadTop);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        // Permukaan jalan malam basah & kilau tepi jalur (tetap terlihat walau hujan berhenti)
        const gTop = h * 0.61;
        const gG = ctx.createLinearGradient(0, gTop, 0, h);
        gG.addColorStop(0, "rgba(15,23,42,0)");
        gG.addColorStop(0.18, `rgba(15,23,42,${0.62 * sceneFade})`);
        gG.addColorStop(0.55, `rgba(22,33,56,${0.76 * sceneFade})`);
        gG.addColorStop(1, `rgba(12,19,34,${0.92 * sceneFade})`);
        ctx.fillStyle = gG;
        ctx.fillRect(0, gTop, w, h - gTop);

        ctx.save();
        ctx.strokeStyle = `rgba(148, 163, 184, ${0.22 * sceneFade})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(0, roadTop);
        ctx.lineTo(w, roadTop);
        ctx.moveTo(0, roadBot);
        ctx.lineTo(w, roadBot);
        ctx.stroke();

        // Tekstur batu jalan basah bergulir ke kiri saat melangkah
        act1GroundMarks.forEach((gm) => {
          gm.x -= act1WalkSpeed * dt;
          if (gm.x < -gm.len) {
            gm.x = w + rand(10, 80);
            gm.y = rand(roadTop + 10, roadBot - 10);
          }
          ctx.strokeStyle = `rgba(186, 230, 253, ${gm.a * 0.85 * sceneFade})`;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(gm.x, gm.y);
          ctx.lineTo(gm.x + gm.len, gm.y);
          ctx.stroke();
        });
        ctx.restore();

        mistLayers.forEach((m) => {
          m.update(dt);
          m.draw(ctx, rainOpacity);
        });

        // Lampu jalan klasik di tepi rute yang menyala hangat saat dilewati
        act1Milestones.forEach((ms) => {
          ms.x -= roadScrollSpeed * dt;
          if (!ms.lit && ms.x <= act1WalkerX + 18) {
            ms.lit = true;
            SFX.orbCatch(Math.floor(prog * 5));
          }
          ms.glow = lerp(ms.glow, ms.lit ? 1 : 0, dt * 5);
          if (ms.x < -70) {
            ms.x = w + rand(160, 320);
            ms.lit = false;
            ms.glow = 0;
          }

          ctx.save();
          ctx.globalAlpha = isTransitioning ? rainOpacity : 1;
          const baseY = ms.y + 8;
          const topY = ms.y - 36;
          // Tiang lampu melengkung
          ctx.strokeStyle = ms.lit
            ? "rgba(253, 230, 138, 0.52)"
            : "rgba(100, 116, 139, 0.45)";
          ctx.lineWidth = 2.2;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(ms.x, baseY);
          ctx.lineTo(ms.x, topY + 8);
          ctx.quadraticCurveTo(ms.x, topY, ms.x + 11, topY + 2);
          ctx.stroke();

          const lampX = ms.x + 11;
          const lampY = topY + 5;
          if (ms.glow > 0.04) {
            // Kerucut cahaya lembut jatuh ke jalan basah
            const coneG = ctx.createLinearGradient(
              lampX,
              lampY,
              lampX,
              baseY + 24,
            );
            coneG.addColorStop(0, `rgba(254, 240, 138, ${0.22 * ms.glow})`);
            coneG.addColorStop(1, "transparent");
            ctx.fillStyle = coneG;
            ctx.beginPath();
            ctx.moveTo(lampX - 3, lampY);
            ctx.lineTo(lampX + 3, lampY);
            ctx.lineTo(lampX + 26, baseY + 24);
            ctx.lineTo(lampX - 26, baseY + 24);
            ctx.closePath();
            ctx.fill();

            const lg = ctx.createRadialGradient(
              lampX,
              lampY,
              2,
              lampX,
              lampY,
              34 * ms.glow,
            );
            lg.addColorStop(0, `rgba(254, 249, 195, ${0.82 * ms.glow})`);
            lg.addColorStop(0.5, `rgba(253, 224, 71, ${0.3 * ms.glow})`);
            lg.addColorStop(1, "transparent");
            ctx.fillStyle = lg;
            ctx.beginPath();
            ctx.arc(lampX, lampY, 34 * ms.glow, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = ms.lit ? "#fef08a" : "rgba(148, 163, 184, 0.48)";
          ctx.beginPath();
          ctx.arc(lampX, lampY, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        });

        // Genangan air reflektif di jalan yang bergulir & bisa dihindari (jangan ada di dekat lentera mati)
        act1Puddles.forEach((pd) => {
          pd.x -= roadScrollSpeed * dt;
          if (pd.x < -70) {
            pd.x = w + rand(80, 260);
            if (Math.abs(pd.x - destX) < 150) {
              pd.x = destX + rand(155, 280);
            }
            pd.y = rand(roadTop + 20, roadBot - 20);
            pd.hit = false;
          }
          const nearDeadLantern = Math.hypot(pd.x - destX, pd.y - destY) < 145;
          const puddleClear = Math.min(
            1,
            Math.max(0, (Math.hypot(pd.x - destX, pd.y - destY) - 95) / 55),
          );

          if (
            !pd.hit &&
            !nearDeadLantern &&
            !isTransitioning &&
            act1Cutscene === 0 &&
            act1WalkSpeed > 25 &&
            Math.hypot(
              (act1WalkerX - pd.x) / pd.rx,
              (act1WalkerY - pd.y) / pd.ry,
            ) < 0.95
          ) {
            pd.hit = true;
            act1SlowTimer = 0.48;
            SFX.waterSplash();
            ripples.push({ x: pd.x, y: pd.y, rx: 8, spd: 58, a: 0.9 });
            for (let k = 0; k < 18; k++) {
              splashes.push({
                x: act1WalkerX + rand(-8, 8),
                y: act1WalkerY + 4,
                vx: rand(-105, 105),
                vy: rand(-145, -50),
                a: 0.95,
                r: rand(1.2, 2.4),
              });
            }
          }

          ctx.save();
          ctx.globalAlpha = (isTransitioning ? rainOpacity : 1) * puddleClear;
          const pg = ctx.createRadialGradient(pd.x, pd.y, 2, pd.x, pd.y, pd.rx);
          pg.addColorStop(0, "rgba(56, 189, 248, 0.24)");
          pg.addColorStop(0.65, "rgba(30, 58, 138, 0.42)");
          pg.addColorStop(1, "rgba(15, 23, 42, 0.15)");
          ctx.fillStyle = pg;
          ctx.strokeStyle = "rgba(186, 230, 253, 0.34)";
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.ellipse(pd.x, pd.y, pd.rx, pd.ry, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          // Kilau riak kecil di tengah genangan
          const sheen = 0.35 + 0.35 * Math.sin(totalTime * 3.5 + pd.x * 0.05);
          ctx.strokeStyle = `rgba(224, 242, 254, ${sheen * 0.45})`;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.ellipse(
            pd.x - 3,
            pd.y - 1,
            pd.rx * 0.48,
            pd.ry * 0.36,
            0,
            0,
            Math.PI * 2,
          );
          ctx.stroke();
          ctx.restore();
        });

        // Sosok pejalan kaki bermantel hujan, ransel kecil, & lentera gantung
        const wx = act1WalkerX;
        const wy = act1WalkerY - 17 - stepBob;
        const stride = Math.sin(act1WalkPhase) * walkAmp;
        const liftBack = Math.max(0, -Math.cos(act1WalkPhase)) * 4 * walkAmp;
        const liftFront = Math.max(0, Math.cos(act1WalkPhase)) * 4 * walkAmp;
        // Berdiri sejenak setelah sampai (1.8s - 2.7s), lalu jongkok & menunduk (2.7s - 3.5s)
        const inspectRaw =
          act1Cutscene > 2.7 ? Math.min(1, (act1Cutscene - 2.7) / 0.75) : 0;
        const inspectEase = inspectRaw * inspectRaw * (3 - 2 * inspectRaw);
        const lean = 0.11 * walkAmp + 0.22 * inspectEase;
        const crouch = 0.36 * inspectEase;
        const lanternSwing =
          Math.sin(act1WalkPhase * 0.5 + totalTime * 2.2) *
          (0.08 + 0.12 * walkAmp);
        const reachArm =
          act1Cutscene > 11.3 && act1Cutscene < 12.7
            ? Math.sin(Math.min(1, (act1Cutscene - 11.3) / 1.4) * Math.PI) *
              0.75
            : 0;
        ctx.save();
        ctx.globalAlpha = sceneFade;
        // Pendar hangat lentera ke jalan basah di bawah kaki
        const roadGlow = ctx.createRadialGradient(
          wx + 14,
          act1WalkerY + 18,
          2,
          wx + 14,
          act1WalkerY + 18,
          58,
        );
        roadGlow.addColorStop(0, "rgba(254, 240, 138, 0.32)");
        roadGlow.addColorStop(0.55, "rgba(251, 191, 36, 0.11)");
        roadGlow.addColorStop(1, "transparent");
        ctx.fillStyle = roadGlow;
        ctx.beginPath();
        ctx.ellipse(wx + 14, act1WalkerY + 18, 58, 19, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        drawTraveler(ctx, wx, wy, {
          stride,
          liftBack,
          liftFront,
          lean,
          walkAmp,
          armRaise: reachArm,
          crouch,
          hasSatchel: true,
          hasLantern: true,
          hasUmbrella: true,
          lanternSwing,
          alpha: sceneFade,
        });

        // Tabir kabut pekat di ujung kanan jalan (perlahan terbuka menjelang akhir rute)
        const fogOpen = Math.max(0, (prog - 0.72) / 0.28);
        const fogStart = Math.max(wx + 90, w * (0.48 + fogOpen * 0.42));
        const veilG = ctx.createLinearGradient(fogStart, 0, w, 0);
        veilG.addColorStop(0, "rgba(8, 13, 28, 0)");
        veilG.addColorStop(
          1,
          `rgba(8, 13, 28, ${0.84 * (1 - fogOpen * 0.65) * sceneFade})`,
        );
        ctx.fillStyle = veilG;
        ctx.fillRect(fogStart, h * 0.45, w - fogStart, h * 0.55);

        // Jembatan visual Babak 1 -> 2: lentera mati terpasang di jalan (diam di jalan, ikut scroll jalan)
        if (destX < w + 80) {
          ctx.save();
          ctx.globalAlpha = sceneFade;

          // Pendar lentera (redup saat mati, bersinar terang setelah dinyalakan di cutscene)
          const litAmt = act1CutsceneLit ? 1 : 0.08;
          const glowRad = act1CutsceneLit ? 105 : 28;
          const dg = ctx.createRadialGradient(
            destX,
            destY - 14,
            4,
            destX,
            destY - 14,
            glowRad,
          );
          dg.addColorStop(0, `rgba(255, 251, 235, ${0.85 * litAmt})`);
          dg.addColorStop(0.45, `rgba(253, 224, 71, ${0.42 * litAmt})`);
          dg.addColorStop(1, "transparent");
          ctx.fillStyle = dg;
          ctx.beginPath();
          ctx.arc(destX, destY - 14, glowRad, 0, Math.PI * 2);
          ctx.fill();

          // Batu tumpuan berlumut & lembaran kertas kusut kecil
          const stoneG = ctx.createLinearGradient(
            destX,
            destY - 4,
            destX,
            destY + 12,
          );
          stoneG.addColorStop(0, "#334155");
          stoneG.addColorStop(1, "#0f172a");
          ctx.fillStyle = stoneG;
          ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.ellipse(destX, destY + 6, 30, 10, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          [
            [-18, 5, -0.3],
            [15, 7, 0.25],
            [23, -1, -0.15],
          ].forEach(([ox, oy, rot]) => {
            ctx.save();
            ctx.translate(destX + ox, destY + oy);
            ctx.rotate(rot);
            ctx.fillStyle = act1CutsceneLit
              ? "rgba(241, 245, 249, 0.92)"
              : "rgba(148, 163, 184, 0.58)";
            ctx.beginPath();
            ctx.moveTo(-5, -3);
            ctx.lineTo(5, -4);
            ctx.lineTo(4, 3);
            ctx.lineTo(-4, 4);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          });

          // Lentera klasik detail di atas batu
          const lx = destX;
          const ly = destY - 10;

          // Cincin pegangan atas lentera
          ctx.strokeStyle = act1CutsceneLit ? "#fbbf24" : "#64748b";
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(lx, ly - 15, 3.2, 0, Math.PI * 2);
          ctx.stroke();

          // Kaca lentera (gelap saat mati, keemasan hangat saat menyala)
          ctx.fillStyle = act1CutsceneLit
            ? "rgba(254, 240, 138, 0.72)"
            : "rgba(15, 23, 42, 0.88)";
          ctx.strokeStyle = act1CutsceneLit ? "#fde047" : "#94a3b8";
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(lx - 7, ly - 9);
          ctx.lineTo(lx + 7, ly - 9);
          ctx.lineTo(lx + 5.5, ly + 8);
          ctx.lineTo(lx - 5.5, ly + 8);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Jeruji vertikal rumah lentera & kilau kaca
          ctx.strokeStyle = act1CutsceneLit
            ? "rgba(180, 83, 9, 0.65)"
            : "rgba(100, 116, 139, 0.6)";
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.moveTo(lx - 2.4, ly - 9);
          ctx.lineTo(lx - 1.8, ly + 8);
          ctx.moveTo(lx + 2.4, ly - 9);
          ctx.lineTo(lx + 1.8, ly + 8);
          ctx.stroke();

          // Topi & alas lentera
          ctx.fillStyle = act1CutsceneLit ? "#b45309" : "#334155";
          ctx.beginPath();
          ctx.moveTo(lx - 9, ly - 9);
          ctx.lineTo(lx, ly - 14);
          ctx.lineTo(lx + 9, ly - 9);
          ctx.closePath();
          ctx.fill();
          ctx.fillRect(lx - 7.5, ly + 8, 15, 3);

          // Sumbu mati vs nyala api lentera
          if (act1CutsceneLit) {
            ctx.fillStyle = "#fffbeb";
            ctx.beginPath();
            ctx.ellipse(lx, ly, 3.2, 4.5, 0, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillStyle = "#475569";
            ctx.fillRect(lx - 2, ly + 3, 4, 5);
            ctx.strokeStyle = "#1e293b";
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(lx, ly + 3);
            ctx.lineTo(lx, ly + 0.5);
            ctx.stroke();
          }
          ctx.restore();
        }

        // Rangkaian 3 bubble chat dramatis dengan jeda napas yang cukup selama cutscene Babak 1 -> 2
        if (act1Cutscene > 0 && !isTransitioning) {
          const showBubble = (tStart, tEnd, txt) => {
            if (act1Cutscene < tStart || act1Cutscene > tEnd) return;
            const bA =
              act1Cutscene < tStart + 0.35
                ? (act1Cutscene - tStart) / 0.35
                : act1Cutscene > tEnd - 0.4
                  ? Math.max(0, (tEnd - act1Cutscene) / 0.4)
                  : 1;
            drawSpeechBubble(ctx, wx + 8, wy - 60, txt, bA);
          };
          showBubble(3.6, 5.8, "Eh? Lentera siapa ini?");
          showBubble(7.5, 9.8, "Loh hujannya berhenti, sok dramatis...");
          showBubble(
            10.2,
            12.8,
            "Tapi kayanya lenteranya masih bisa dinyalain deh...",
          );
        }

        ctx.restore(); // Tutup transformasi zoom-in kamera Babak 1

        if (act1Cutscene > 0) {
          uiStatus.classList.remove("visible");
        } else {
          setStatus(`PERJALANAN DITEMPUH: ${Math.floor(prog * 100)}%`);
        }
        if (act1Cutscene >= 13.8 && actTextFinished && !isTransitioning) {
          advanceAct(1000);
        }

        for (let i = ripples.length - 1; i >= 0; i--) {
          let r = ripples[i];
          r.rx += r.spd * dt;
          r.a -= dt * 0.42;
          if (r.a <= 0) ripples.splice(i, 1);
          else {
            ctx.strokeStyle = `rgba(186,230,253,${r.a * rainOpacity})`;
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            ctx.ellipse(r.x, r.y, r.rx, r.rx * 0.26, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        for (let i = splashes.length - 1; i >= 0; i--) {
          let s = splashes[i];
          s.vy += 260 * dt;
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          s.a -= dt * 1.4;
          if (s.a <= 0) splashes.splice(i, 1);
          else {
            ctx.fillStyle = `rgba(224,242,254,${s.a * rainOpacity})`;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        raindrops.forEach((r) => {
          r.update(dt, 52, wx, wy, rainOpacity);
          r.draw(ctx, rainOpacity);
        });
        for (let i = goldenMotes.length - 1; i >= 0; i--) {
          let g = goldenMotes[i];
          g.x += g.vx * dt;
          g.y += g.vy * dt;
          g.a -= dt * 0.95;
          if (g.a <= 0) goldenMotes.splice(i, 1);
          else {
            ctx.fillStyle = `rgba(254,243,199,${g.a})`;
            ctx.beginPath();
            ctx.arc(g.x, g.y, g.s, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      function runAct2(dt) {
        const enterFade = Math.min(1, actTime * 1.3);
        const exitFade = isTransitioning
          ? Math.max(0, 1 - transProg * 1.35)
          : 1;
        const stageFade = enterFade * exitFade;
        const liftedCount = crumpledPapers.filter((p) => p.liftProg > 0).length;
        const hopeProg =
          crumpledPapers.length > 0 ? liftedCount / crumpledPapers.length : 0;
        act2LanternGlow = Math.max(0, act2LanternGlow - dt * 1.8);

        if (act2Cutscene > 0 && !isTransitioning) {
          act2Cutscene += dt;
          if (act2Cutscene >= 4.4 && !act2CutsceneLaunched) {
            act2CutsceneLaunched = true;
            SFX.paperBurn();
            SFX.lanternRelease();
          }
          if (act2Cutscene >= 4.4) {
            const liftT = Math.min(1, (act2Cutscene - 4.4) / 4.2);
            act2LanternLiftY = Math.pow(liftT, 1.35) * (h * 0.48);
            if (fireflies.length < 60 && Math.random() < 0.5) {
              fireflies.push({
                x: cx + rand(-14, 14),
                y: h * 0.57 - act2LanternLiftY + 14,
                vx: rand(-22, 22),
                vy: rand(12, 48),
                a: 0.9,
                s: rand(1.3, 2.5),
                ambient: false,
              });
            }
          }
        }

        const lx = cx;
        const ly = h * 0.57 - act2LanternLiftY + Math.sin(totalTime * 2) * 3.5;

        // Kegelapan perlahan menghangat dari lentera tengah saat kertas disatukan
        const warmR = Math.max(w, h) * (0.22 + hopeProg * 0.52);
        const hg = ctx.createRadialGradient(lx, ly, 8, lx, ly, warmR);
        hg.addColorStop(
          0,
          `rgba(253, 230, 138, ${(0.12 + hopeProg * 0.24 + act2LanternGlow * 0.16) * stageFade})`,
        );
        hg.addColorStop(
          0.45,
          `rgba(251, 146, 60, ${(0.04 + hopeProg * 0.08) * stageFade})`,
        );
        hg.addColorStop(1, "transparent");
        ctx.fillStyle = hg;
        ctx.fillRect(0, 0, w, h);

        // Interaksi seret 1 kertas dari gelap ke lentera tengah
        const justPressed = input.isDown && !act2WasDown;
        act2WasDown = input.isDown;
        const collectPaperToLantern = (p) => {
          p.liftProg = 1;
          act2LanternGlow = 1;
          SFX.paperBurn(1.0);
          for (let i = 0; i < 16; i++) {
            const ang = (i / 16) * Math.PI * 2;
            const spd = rand(40, 115);
            fireflies.push({
              x: lx + rand(-8, 8),
              y: ly + rand(-8, 8),
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd - 20,
              a: 1,
              s: rand(1.6, 3.2),
              ambient: false,
            });
          }
        };

        if (isTransitioning) {
          act2ActivePaper = null;
        } else if (!input.isDown) {
          if (
            act2ActivePaper &&
            act2ActivePaper.liftProg === 0 &&
            Math.hypot(act2ActivePaper.x - lx, act2ActivePaper.y - ly) < 70
          ) {
            collectPaperToLantern(act2ActivePaper);
          }
          act2ActivePaper = null;
        } else {
          if (justPressed && !act2ActivePaper) {
            let bestDist = 50;
            crumpledPapers.forEach((p) => {
              if (p.liftProg > 0) return;
              const d = Math.hypot(p.x - input.x, p.y - input.y);
              if (d < bestDist) {
                bestDist = d;
                act2ActivePaper = p;
              }
            });
          }
          if (act2ActivePaper && act2ActivePaper.liftProg === 0) {
            act2ActivePaper.x = lerp(act2ActivePaper.x, input.x, dt * 22);
            act2ActivePaper.y = lerp(act2ActivePaper.y, input.y, dt * 22);
            act2ActivePaper.w = lerp(act2ActivePaper.w, 0.78, dt * 8);
            if (Math.random() < 0.35) {
              fireflies.push({
                x: act2ActivePaper.x + rand(-8, 8),
                y: act2ActivePaper.y + rand(-8, 8),
                vx: rand(-18, 18),
                vy: rand(-28, -8),
                a: 0.75,
                s: rand(1.2, 2.2),
                ambient: false,
              });
            }
            if (
              Math.hypot(act2ActivePaper.x - lx, act2ActivePaper.y - ly) < 52
            ) {
              collectPaperToLantern(act2ActivePaper);
              act2ActivePaper = null;
            }
          }
        }

        // Lentera Tengah (titik tujuan drag & drop, lalu terbang saat cutscene)
        ctx.save();
        ctx.translate(lx, ly);
        ctx.globalAlpha = stageFade;
        if (act2Cutscene === 0) {
          const dropRingR = act2ActivePaper
            ? 56 + Math.sin(totalTime * 6) * 3
            : 48;
          ctx.setLineDash([4, 5]);
          ctx.strokeStyle = `rgba(254, 240, 138, ${act2ActivePaper ? 0.58 : 0.24 + hopeProg * 0.2})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(0, 0, dropRingR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        const flyScale =
          act2Cutscene > 4.4
            ? Math.max(0.55, 1 - (act2Cutscene - 4.4) * 0.1)
            : 1;
        const lSc =
          (0.75 + hopeProg * 0.32 + act2LanternGlow * 0.12) * flyScale;
        ctx.scale(lSc, lSc);
        const coreB = ctx.createLinearGradient(0, -22, 0, 18);
        coreB.addColorStop(0, hopeProg > 0.2 ? "#fef08a" : "#fed7aa");
        coreB.addColorStop(0.55, "#fb923c");
        coreB.addColorStop(1, "#c2410c");
        ctx.fillStyle = coreB;
        ctx.beginPath();
        ctx.moveTo(-10, -20);
        ctx.quadraticCurveTo(0, -23, 10, -20);
        ctx.bezierCurveTo(16, -8, 15, 6, 9, 17);
        ctx.lineTo(-9, 17);
        ctx.bezierCurveTo(-15, 6, -16, -8, -10, -20);
        ctx.fill();
        ctx.fillStyle = "#431407";
        ctx.fillRect(-9, 16, 18, 2.5);
        const flameR = 10 + hopeProg * 6 + Math.sin(totalTime * 7) * 1.5;
        const fg = ctx.createRadialGradient(0, 7, 1, 0, 6, flameR);
        fg.addColorStop(0, "#ffffff");
        fg.addColorStop(0.45, "rgba(254, 240, 138, 0.9)");
        fg.addColorStop(1, "transparent");
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.arc(0, 6, flameR, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Garis penuntun lembut saat menyeret kertas menuju lentera tengah
        if (act2ActivePaper && !isTransitioning) {
          ctx.save();
          ctx.setLineDash([4, 6]);
          ctx.strokeStyle = "rgba(253, 230, 138, 0.3)";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(act2ActivePaper.x, act2ActivePaper.y);
          ctx.lineTo(lx, ly);
          ctx.stroke();
          ctx.restore();
        }

        // Senter gelap mengikuti kursor (hanya menerangi, tidak otomatis mengambil)
        const lightR = input.isDown ? 98 : input.hasInteracted ? 88 : 0;
        if (lightR > 0 && !isTransitioning) {
          const lg = ctx.createRadialGradient(
            input.x,
            input.y,
            2,
            input.x,
            input.y,
            lightR,
          );
          lg.addColorStop(0, "rgba(254, 249, 195, 0.25)");
          lg.addColorStop(0.45, "rgba(253, 224, 71, 0.08)");
          lg.addColorStop(1, "transparent");
          ctx.fillStyle = lg;
          ctx.beginPath();
          ctx.arc(input.x, input.y, lightR, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = "rgba(254, 249, 195, 0.9)";
          ctx.beginPath();
          ctx.arc(input.x, input.y, 3, 0, Math.PI * 2);
          ctx.fill();
        }

        crumpledPapers.forEach((p) => {
          if (p.liftProg > 0) {
            p.x = lerp(p.x, lx, dt * 8);
            p.y = lerp(p.y, ly, dt * 8);
            p.ms = lerp(p.ms, 0, dt * 6);
            p.w = lerp(p.w, 1, dt * 6);
            p.a = Math.max(0, p.a - dt * 2.2);
            p.draw(ctx);
            return;
          }

          const d = input.hasInteracted
            ? Math.hypot(p.x - input.x, p.y - input.y)
            : 9999;
          const inLight = !isTransitioning && lightR > 0 && d < lightR * 0.82;
          const isCarried = !isTransitioning && p === act2ActivePaper;

          if (!isCarried) {
            p.w = lerp(p.w, inLight ? 0.26 : 0.03, dt * 5);
          }

          const visAlpha = isCarried
            ? 0.96
            : inLight
              ? Math.min(0.62, 0.22 + (1 - d / (lightR * 0.82)) * 0.4)
              : 0.12;
          p.a = isTransitioning
            ? Math.max(0, p.a - dt * 0.85)
            : visAlpha * enterFade;
          p.draw(ctx);

          if (!inLight && !isCarried && !isTransitioning) {
            const glint =
              Math.max(0, Math.sin(totalTime * 2.4 + p.glintPhase) - 0.55) /
              0.45;
            if (glint > 0.05) {
              const gg = ctx.createRadialGradient(p.x, p.y, 0.5, p.x, p.y, 18);
              gg.addColorStop(0, `rgba(253, 230, 138, ${0.42 * glint})`);
              gg.addColorStop(1, "transparent");
              ctx.fillStyle = gg;
              ctx.beginPath();
              ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        });

        for (let i = fireflies.length - 1; i >= 0; i--) {
          const f = fireflies[i];
          if (f.ambient) {
            f.x += (f.vx + Math.sin(totalTime * 1.3 + f.phase) * 10) * dt;
            f.y += (f.vy + Math.cos(totalTime * 1.1 + f.phase) * 8) * dt;
            if (f.x < 10 || f.x > w - 10) f.vx *= -1;
            if (f.y < h * 0.2 || f.y > h * 0.9) f.vy *= -1;
            const pulseA =
              (0.2 + 0.35 * (0.5 + 0.5 * Math.sin(totalTime * 2.5 + f.phase))) *
              stageFade;
            ctx.fillStyle = `rgba(253,230,138,${pulseA})`;
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.s, 0, Math.PI * 2);
            ctx.fill();
            continue;
          }
          f.x += f.vx * dt;
          f.y += f.vy * dt;
          f.a -= dt * 0.45;
          if (f.a <= 0) fireflies.splice(i, 1);
          else {
            ctx.fillStyle = `rgba(253,230,138,${f.a})`;
            ctx.shadowColor = "#fde047";
            ctx.shadowBlur = 14;
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.s, 0, Math.PI * 2);
            ctx.fill();
            ctx.shadowBlur = 0;
          }
        }

        // Cutscene Babak 2 -> 3: karakter dari Babak 1 menerbangkan lentera ke langit malam
        if (act2Cutscene > 0) {
          const csFade = Math.min(1, act2Cutscene / 0.45) * stageFade;
          const charX = cx - 44;
          const charY = h * 0.57 + 16;

          // Bintang-bintang halus mulai bermekaran di langit atas saat lentera naik perlahan
          if (act2Cutscene > 4.0) {
            const starVis = Math.min(1, (act2Cutscene - 4.0) / 3.2) * stageFade;
            ctx.save();
            ctx.globalAlpha = starVis * 0.75;
            for (let si = 0; si < 28; si++) {
              const sx = (((si * 7919 + 4123) % 10000) / 10000) * w;
              const sy = (((si * 5381 + 9871) % 10000) / 10000) * (h * 0.46);
              const sr = 0.7 + (si % 3) * 0.45;
              const tw = 0.5 + 0.5 * Math.sin(totalTime * 2 + si);
              ctx.fillStyle = `rgba(254, 249, 195, ${tw})`;
              ctx.beginPath();
              ctx.arc(sx, sy, sr, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }

          // Gambar karakter pembawa lentera dari Babak 1 yang perlahan menaikkan tangan & melepas lentera
          const armRaise = Math.max(0, Math.min(1, (act2Cutscene - 3.6) / 1.6));
          drawTraveler(ctx, charX, charY, {
            armRaise,
            hasSatchel: true,
            hasLantern: false,
            alpha: csFade,
          });

          // Bubble chat karakter (0.7s - 3.5s)
          if (act2Cutscene > 0.7 && act2Cutscene < 3.5 && !isTransitioning) {
            const bA =
              act2Cutscene < 1.05
                ? (act2Cutscene - 0.7) / 0.35
                : act2Cutscene > 3.1
                  ? Math.max(0, 1 - (act2Cutscene - 3.1) / 0.4)
                  : 1;
            drawSpeechBubble(
              ctx,
              charX,
              charY - 56,
              "Sekarang tinggal diterbangin...",
              bA,
            );
          }
        }

        const newLifted = crumpledPapers.filter((p) => p.liftProg > 0).length;
        if (act2Cutscene > 0) {
          uiStatus.classList.remove("visible");
        } else {
          setStatus(`CAHAYA LENTERA: ${newLifted} / ${crumpledPapers.length}`);
        }

        if (
          newLifted >= crumpledPapers.length &&
          actTextFinished &&
          actTime > 8 &&
          act2Cutscene === 0 &&
          !isTransitioning
        ) {
          act2Cutscene = 0.01;
        }
        if (act2Cutscene >= 8.6 && !isTransitioning) {
          advanceAct(1200);
        }
      }

      function runAct3(dt) {
        const bgFade = isTransitioning ? Math.max(0, 1 - transProg * 1.45) : 1;
        const enterFade = Math.min(1, actTime * 1.2);
        const cosmicA = bgFade * enterFade;

        if (act3Stage === 0 && !isTransitioning) {
          act3Intro += dt;
        }
        const introActive = act3Stage === 0 && act3Intro < 6.0;

        // Kecepatan scroll ke bawah pada background (memberi ilusi kamera ikut naik bersama lentera pada 1.4s - 3.8s)
        let bgScrollVel = 0;
        if (act3Stage === 0 && act3Intro >= 1.3 && act3Intro <= 4.0) {
          const midT = (act3Intro - 1.3) / 2.7;
          bgScrollVel = Math.sin(midT * Math.PI) * 210;
        }
        act3CamScrollY += bgScrollVel * dt;

        // Latar kosmik mulai muncul penuh setelah lentera melewati tengah & naik lagi (4.3s - 5.8s)
        // Saat cutscene menuju Babak 4 dimulai, rasi & nebula perlahan memudar dulu hingga hilang (0.0s - 1.8s)
        const spaceDim =
          act3Cutscene > 0 ? Math.max(0, 1 - act3Cutscene / 1.8) : 1;
        const spaceFade =
          (act3Stage === 0
            ? Math.max(0.18, Math.min(1, (act3Intro - 4.1) / 1.5))
            : 1) * spaceDim;
        const constFade =
          (act3Stage === 0
            ? Math.max(0, Math.min(1, (act3Intro - 4.8) / 1.1))
            : 1) * spaceDim;

        // Latar kosmik lembut: nebula ungu-biru, pita Bima Sakti, & bintang jatuh halus
        ctx.save();
        ctx.globalAlpha = cosmicA * spaceFade;

        // Awan nebula lembut melayang pelan
        const nebulae = [
          {
            x: w * 0.25 + Math.sin(totalTime * 0.12) * 18,
            y: (h * 0.34 + act3CamScrollY * 0.18) % (h * 1.2),
            r: Math.max(w, h) * 0.36,
            c1: "rgba(139, 92, 246, 0.14)",
            c2: "rgba(59, 130, 246, 0.06)",
          },
          {
            x: w * 0.74 + Math.cos(totalTime * 0.1) * 18,
            y: (h * 0.56 + act3CamScrollY * 0.18) % (h * 1.2),
            r: Math.max(w, h) * 0.38,
            c1: "rgba(56, 189, 248, 0.12)",
            c2: "rgba(99, 102, 241, 0.05)",
          },
          {
            x: cx,
            y: (h * 0.22 + act3CamScrollY * 0.18) % (h * 1.2),
            r: Math.max(w, h) * 0.28,
            c1: "rgba(244, 114, 182, 0.09)",
            c2: "rgba(139, 92, 246, 0.03)",
          },
        ];
        nebulae.forEach((nb) => {
          const ng = ctx.createRadialGradient(nb.x, nb.y, 10, nb.x, nb.y, nb.r);
          ng.addColorStop(0, nb.c1);
          ng.addColorStop(0.55, nb.c2);
          ng.addColorStop(1, "transparent");
          ctx.fillStyle = ng;
          ctx.beginPath();
          ctx.arc(nb.x, nb.y, nb.r, 0, Math.PI * 2);
          ctx.fill();
        });

        // Pita debu bintang Bima Sakti diagonal lembut
        for (let ms = 0; ms < 54; ms++) {
          const t = ((ms * 197 + 13) % 100) / 100;
          const offset = (((ms * 373 + 71) % 100) / 100 - 0.5) * (h * 0.34);
          const mx = t * w;
          const my =
            (lerp(h * 0.76, h * 0.18, t) +
              offset +
              act3CamScrollY * 0.28 +
              h * 10) %
            h;
          const tw =
            0.2 + 0.32 * Math.sin(totalTime * (1.2 + (ms % 4) * 0.3) + ms);
          ctx.fillStyle =
            ms % 5 === 0
              ? `rgba(254, 243, 199, ${tw})`
              : `rgba(219, 234, 254, ${tw * 0.85})`;
          ctx.beginPath();
          ctx.arc(mx, my, 0.65 + (ms % 3) * 0.35, 0, Math.PI * 2);
          ctx.fill();
        }

        // Bintang jatuh tipis sesekali di kejauhan
        const shootCycle = totalTime % 7.5;
        if (shootCycle < 0.75 && spaceFade > 0.6) {
          const st = shootCycle / 0.75;
          const sx0 = w * 0.78 - st * w * 0.26;
          const sy0 = h * 0.14 + st * h * 0.16;
          const sa = Math.sin(st * Math.PI) * 0.65;
          const sg = ctx.createLinearGradient(sx0, sy0, sx0 + 48, sy0 - 28);
          sg.addColorStop(0, `rgba(255, 251, 235, ${sa})`);
          sg.addColorStop(1, "transparent");
          ctx.strokeStyle = sg;
          ctx.lineWidth = 1.6;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(sx0, sy0);
          ctx.lineTo(sx0 + 48, sy0 - 28);
          ctx.stroke();
        }
        ctx.restore();

        // Bintang latar berkelap-kelip (ikut scroll ke bawah saat kamera mengikuti lentera naik)
        act3BgStars.forEach((bs, idx) => {
          const sy = (bs.y + act3CamScrollY * (0.45 + (idx % 3) * 0.25)) % h;
          const tw = 0.28 + 0.38 * Math.sin(totalTime * bs.spd + bs.phase);
          ctx.fillStyle =
            idx % 6 === 0
              ? `rgba(254, 243, 199, ${tw * cosmicA})`
              : idx % 3 === 0
                ? `rgba(191, 219, 254, ${tw * cosmicA})`
                : `rgba(241, 245, 249, ${tw * cosmicA})`;
          ctx.beginPath();
          ctx.arc(bs.x, sy, bs.r, 0, Math.PI * 2);
          ctx.fill();
        });

        // Animasi intro Babak 3: lentera dari Babak 2 naik dari bawah -> berhenti di tengah (kamera ikut naik) -> melesat ke atas
        if (act3Stage === 0 && act3Intro < 5.6) {
          let ly;
          let lScale = 0.72;
          let lAlpha = 1;
          if (act3Intro < 1.8) {
            const t = act3Intro / 1.8;
            const e = 1 - Math.pow(1 - t, 3);
            ly = lerp(h + 45, h * 0.56, e);
          } else if (act3Intro < 3.6) {
            ly = h * 0.56 + Math.sin(totalTime * 2.5) * 3;
          } else {
            const t = Math.min(1, (act3Intro - 3.6) / 1.8);
            const e = Math.pow(t, 1.8);
            ly = lerp(h * 0.56, -85, e);
            lScale = lerp(0.72, 0.38, e);
            lAlpha = Math.max(0, 1 - t * 1.15);
          }
          const lx = cx + Math.sin(totalTime * 1.4) * 6;
          ctx.save();
          ctx.translate(lx, ly);
          ctx.scale(lScale, lScale);
          ctx.globalAlpha = lAlpha * bgFade;

          const haloG = ctx.createRadialGradient(0, 0, 6, 0, 0, 62);
          haloG.addColorStop(0, "rgba(254, 240, 138, 0.52)");
          haloG.addColorStop(0.5, "rgba(251, 146, 60, 0.18)");
          haloG.addColorStop(1, "transparent");
          ctx.fillStyle = haloG;
          ctx.beginPath();
          ctx.arc(0, 0, 62, 0, Math.PI * 2);
          ctx.fill();

          const coreB = ctx.createLinearGradient(0, -22, 0, 18);
          coreB.addColorStop(0, "#fef08a");
          coreB.addColorStop(0.55, "#fb923c");
          coreB.addColorStop(1, "#c2410c");
          ctx.fillStyle = coreB;
          ctx.beginPath();
          ctx.moveTo(-10, -20);
          ctx.quadraticCurveTo(0, -23, 10, -20);
          ctx.bezierCurveTo(16, -8, 15, 6, 9, 17);
          ctx.lineTo(-9, 17);
          ctx.bezierCurveTo(-15, 6, -16, -8, -10, -20);
          ctx.fill();
          ctx.fillStyle = "#431407";
          ctx.fillRect(-9, 16, 18, 2.5);
          ctx.fillStyle = "#fffbeb";
          ctx.beginPath();
          ctx.arc(0, 6, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // Warna bercahaya tiap rasi bintang
        const constThemes = [
          {
            line: "rgba(253, 224, 71, 0.82)",
            glow: "rgba(253, 224, 71, 0.28)",
            star: "rgba(254, 240, 138, 0.9)",
          },
          {
            line: "rgba(125, 211, 252, 0.85)",
            glow: "rgba(56, 189, 248, 0.3)",
            star: "rgba(186, 230, 253, 0.9)",
          },
          {
            line: "rgba(249, 168, 212, 0.85)",
            glow: "rgba(244, 114, 182, 0.3)",
            star: "rgba(251, 207, 232, 0.9)",
          },
        ];

        // Gambar rasi yang sudah selesai dirangkai (berwarna & glowing) — hilang saat cutscene masuk
        if (spaceDim > 0.01) {
          act3Completed.forEach((comp, cIdx) => {
            const theme = constThemes[cIdx % constThemes.length];
            ctx.save();
            ctx.globalAlpha = 0.82 * bgFade * spaceDim;
            const traceComp = () => {
              ctx.beginPath();
              comp.nodes.forEach((nd, i) => {
                if (i === 0) ctx.moveTo(nd.x, nd.y);
                else ctx.lineTo(nd.x, nd.y);
              });
              if (comp.closePair) {
                const [a, b] = comp.closePair;
                ctx.moveTo(comp.nodes[a].x, comp.nodes[a].y);
                ctx.lineTo(comp.nodes[b].x, comp.nodes[b].y);
              }
            };
            ctx.strokeStyle = theme.glow;
            ctx.lineWidth = 5.5;
            ctx.lineCap = "round";
            traceComp();
            ctx.stroke();

            ctx.strokeStyle = theme.line;
            ctx.lineWidth = 1.8;
            traceComp();
            ctx.stroke();

            comp.nodes.forEach((nd) => {
              if (!nd.tint) nd.tint = theme.star;
              nd.draw(ctx, -1, 0.85 * bgFade * spaceDim);
            });

            const minX = Math.min(...comp.nodes.map((n) => n.x));
            const maxX = Math.max(...comp.nodes.map((n) => n.x));
            const maxY = Math.max(...comp.nodes.map((n) => n.y));
            ctx.fillStyle = theme.line;
            ctx.font = '400 10px "Inter", sans-serif';
            ctx.textAlign = "center";
            ctx.fillText(comp.name, (minX + maxX) * 0.5, maxY + 22);
            ctx.restore();
          });
        }

        const justPressed = input.isDown && !act3WasDown;
        act3WasDown = input.isDown;
        const startGrabR = w < 600 ? 30 : 26;
        const snapR = w < 600 ? 17 : 14;
        const magnetR = w < 600 ? 30 : 26;
        let drawTipX = input.x;
        let drawTipY = input.y;

        if (isTransitioning || constFade < 0.5) {
          act3Dragging = false;
          if (isTransitioning) {
            starNodes.forEach((s) => (s.a = Math.max(0, s.a - dt * 2)));
          }
        } else if (!act3Done && act3Cur < starNodes.length) {
          if (!input.isDown) {
            act3Dragging = false;
          } else {
            if (justPressed) {
              if (act3Cur === 0) {
                const firstStar = starNodes[0];
                if (
                  Math.hypot(input.x - firstStar.x, input.y - firstStar.y) <=
                  startGrabR
                ) {
                  firstStar.con = true;
                  SFX.starConnect(0);
                  act3Cur = 1;
                  act3Dragging = true;
                  act3PrevTipX = input.x;
                  act3PrevTipY = input.y;
                  for (let i = 0; i < 16; i++)
                    stardust.push({
                      x: firstStar.x,
                      y: firstStar.y,
                      vx: rand(-95, 95),
                      vy: rand(-95, 95),
                      a: 1,
                      s: rand(1, 2.6),
                    });
                }
              } else {
                const anchor = starNodes[act3Cur - 1];
                if (
                  Math.hypot(input.x - anchor.x, input.y - anchor.y) <=
                  startGrabR
                ) {
                  act3Dragging = true;
                  act3PrevTipX = input.x;
                  act3PrevTipY = input.y;
                }
              }
            }

            if (act3Dragging && act3Cur > 0 && act3Cur < starNodes.length) {
              const ts = starNodes[act3Cur];
              const d = Math.hypot(input.x - ts.x, input.y - ts.y);
              if (d < magnetR) {
                const pull = Math.pow(1 - d / magnetR, 1.8) * 0.42;
                drawTipX = lerp(input.x, ts.x, pull);
                drawTipY = lerp(input.y, ts.y, pull);
              }
              const segD = distPointToSegment(
                ts.x,
                ts.y,
                act3PrevTipX,
                act3PrevTipY,
                input.x,
                input.y,
              );
              act3PrevTipX = input.x;
              act3PrevTipY = input.y;
              if (d <= snapR || segD <= snapR * 0.85) {
                ts.con = true;
                SFX.starConnect(act3Cur);
                act3Cur++;
                act3Dragging = false;
                for (let i = 0; i < 18; i++)
                  stardust.push({
                    x: ts.x,
                    y: ts.y,
                    vx: rand(-110, 110),
                    vy: rand(-110, 110),
                    a: 1,
                    s: rand(1, 2.8),
                  });
              }
            }
          }
        }

        if (!act3Done && constFade > 0.02) {
          const curTheme = constThemes[act3Stage % constThemes.length];
          const traceActive = () => {
            ctx.beginPath();
            for (let i = 0; i < act3Cur; i++) {
              if (i === 0) ctx.moveTo(starNodes[i].x, starNodes[i].y);
              else ctx.lineTo(starNodes[i].x, starNodes[i].y);
            }
            const cDef = CONSTELLATIONS[act3Stage];
            if (act3Cur >= starNodes.length && cDef.closePair) {
              const [a, b] = cDef.closePair;
              ctx.moveTo(starNodes[a].x, starNodes[a].y);
              ctx.lineTo(starNodes[b].x, starNodes[b].y);
            }
            if (
              act3Dragging &&
              input.isDown &&
              act3Cur > 0 &&
              act3Cur < starNodes.length &&
              !isTransitioning
            )
              ctx.lineTo(drawTipX, drawTipY);
          };
          ctx.save();
          ctx.globalAlpha = constFade;
          ctx.lineCap = "round";
          ctx.strokeStyle = curTheme.glow;
          ctx.lineWidth = 6;
          traceActive();
          ctx.stroke();

          ctx.strokeStyle = curTheme.line;
          ctx.lineWidth = 2.1;
          traceActive();
          ctx.stroke();
          ctx.restore();

          const anchorIdx =
            !act3Dragging && act3Cur > 0 && act3Cur < starNodes.length
              ? act3Cur - 1
              : act3Cur === 0
                ? 0
                : -1;
          starNodes.forEach((s) => {
            if (!s.tint) s.tint = curTheme.star;
            if (!isTransitioning && constFade > 0.2 && s.a < 1)
              s.a = Math.min(1, s.a + dt * 2);
            s.pulse += dt * 3;
            s.draw(ctx, act3Dragging ? act3Cur : -1, constFade, anchorIdx);
          });
        }

        for (let i = stardust.length - 1; i >= 0; i--) {
          let s = stardust[i];
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          s.a -= dt * 1.2;
          if (s.a <= 0) stardust.splice(i, 1);
          else {
            ctx.fillStyle = `rgba(253,230,138,${s.a})`;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.s, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        const doneCount = act3Completed.length;
        if (act3Cutscene > 0 || introActive) {
          uiStatus.classList.remove("visible");
        } else {
          setStatus(`RASI BINTANG: ${doneCount} / 3`);
        }

        if (!act3Done && act3Cur >= starNodes.length && !isTransitioning) {
          if (act3HoldTimer === 0) {
            const cDef = CONSTELLATIONS[act3Stage];
            SFX.constellationComplete();
            act3Completed.push({
              name: cDef.name,
              nodes: starNodes,
              closePair: cDef.closePair,
            });
          }
          act3HoldTimer += dt;
          if (act3Stage < CONSTELLATIONS.length - 1) {
            if (act3HoldTimer >= 0.75) {
              act3Stage++;
              setupAct(3);
            }
          } else {
            act3Done = true;
          }
        }

        // Cutscene Babak 3 -> 4: rasi memudar (0-1.8s) -> jeda -> muncul medan jalan Babak 1 & karakter (2.3s+) -> melipat kertas -> lempar ke kanan
        if (act3Cutscene > 0) {
          act3Cutscene += dt;
          const csFade =
            Math.max(0, Math.min(1, (act3Cutscene - 2.3) / 1.1)) * bgFade;
          const roadTop = h * 0.64;
          const roadBot = h * 0.88;
          const charX = cx - 64;
          const charY = (roadTop + roadBot) * 0.52;

          // Efek suara penemuan kertas, lipat kertas, & lempar pesawat tepat pada waktunya
          if (act3Cutscene >= 2.5 && act3Cutscene - dt < 2.5) {
            SFX.paperDiscover();
          }
          if (act3Cutscene >= 10.7 && act3Cutscene - dt < 10.7) {
            SFX.paperFold();
          }
          if (act3Cutscene >= 16.1 && act3Cutscene - dt < 16.1) {
            SFX.windBlow();
          }

          // Kurva jongkok (9.8s-10.6s turun, 10.6s-12.9s jongkok melipat, 12.9s-13.8s berdiri lagi)
          const smooth01 = (t) => t * t * (3 - 2 * t);
          let crouch = 0;
          if (act3Cutscene >= 9.8 && act3Cutscene < 10.6) {
            crouch = smooth01((act3Cutscene - 9.8) / 0.8);
          } else if (act3Cutscene >= 10.6 && act3Cutscene <= 12.9) {
            crouch = 1;
          } else if (act3Cutscene > 12.9 && act3Cutscene < 13.8) {
            crouch = 1 - smooth01((act3Cutscene - 12.9) / 0.9);
          }

          const foldT = Math.max(0, Math.min(1, (act3Cutscene - 10.3) / 2.6));
          const throwT = Math.max(0, Math.min(1, (act3Cutscene - 16.1) / 2.4));

          if (csFade > 0.01) {
            // Latar pepohonan jauh di atas tepi jalan (konsisten dengan Babak 1)
            ctx.save();
            ctx.globalAlpha = 0.55 * csFade;
            const treeSpan = 160;
            ctx.fillStyle = "rgba(8, 13, 28, 0.9)";
            for (let tx = 0; tx < w + treeSpan; tx += treeSpan) {
              ctx.beginPath();
              ctx.moveTo(tx, roadTop);
              ctx.quadraticCurveTo(
                tx + 28,
                roadTop - 52,
                tx + 58,
                roadTop - 22,
              );
              ctx.quadraticCurveTo(
                tx + 92,
                roadTop - 68,
                tx + 130,
                roadTop - 16,
              );
              ctx.quadraticCurveTo(
                tx + 148,
                roadTop - 36,
                tx + treeSpan,
                roadTop,
              );
              ctx.closePath();
              ctx.fill();
            }
            ctx.restore();

            // Permukaan jalan malam & garis tepi jalan (sama seperti Babak 1)
            const gTop = h * 0.61;
            const gG = ctx.createLinearGradient(0, gTop, 0, h);
            gG.addColorStop(0, "rgba(15,23,42,0)");
            gG.addColorStop(0.18, `rgba(15,23,42,${0.62 * csFade})`);
            gG.addColorStop(0.55, `rgba(22,33,56,${0.76 * csFade})`);
            gG.addColorStop(1, `rgba(12,19,34,${0.92 * csFade})`);
            ctx.fillStyle = gG;
            ctx.fillRect(0, gTop, w, h - gTop);

            ctx.save();
            ctx.strokeStyle = `rgba(148, 163, 184, ${0.22 * csFade})`;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(0, roadTop);
            ctx.lineTo(w, roadTop);
            ctx.moveTo(0, roadBot);
            ctx.lineTo(w, roadBot);
            ctx.stroke();

            // Tekstur halus di permukaan jalan
            for (let gi = 0; gi < 14; gi++) {
              const gx = (((gi * 317 + 41) % 100) / 100) * w;
              const gy =
                roadTop +
                14 +
                (((gi * 193) % 100) / 100) * (roadBot - roadTop - 28);
              const glen = 14 + (gi % 4) * 6;
              ctx.strokeStyle = `rgba(186, 230, 253, ${0.12 * csFade})`;
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.moveTo(gx, gy);
              ctx.lineTo(gx + glen, gy);
              ctx.stroke();
            }

            // Lampu jalan klasik di kejauhan tepi jalan
            [
              cx - Math.min(220, w * 0.28),
              cx + Math.min(200, w * 0.26),
            ].forEach((lx) => {
              const baseY = roadTop + 8;
              const topY = roadTop - 36;
              ctx.strokeStyle = `rgba(253, 230, 138, ${0.46 * csFade})`;
              ctx.lineWidth = 2.0;
              ctx.lineCap = "round";
              ctx.beginPath();
              ctx.moveTo(lx, baseY);
              ctx.lineTo(lx, topY + 8);
              ctx.quadraticCurveTo(lx, topY, lx + 11, topY + 2);
              ctx.stroke();
              const lg = ctx.createRadialGradient(
                lx + 11,
                topY + 5,
                1,
                lx + 11,
                topY + 5,
                28,
              );
              lg.addColorStop(0, `rgba(254, 240, 138, ${0.48 * csFade})`);
              lg.addColorStop(1, "transparent");
              ctx.fillStyle = lg;
              ctx.beginPath();
              ctx.arc(lx + 11, topY + 5, 28, 0, Math.PI * 2);
              ctx.fill();
            });
            ctx.restore();
          }

          // Posisi tangan menyesuaikan jongkok / siap melempar ke kanan
          let armRaise = 0.28;
          if (crouch > 0) {
            armRaise = lerp(0.28, -0.18, crouch);
          } else if (act3Cutscene >= 13.8 && act3Cutscene < 15.9) {
            armRaise = 0.25;
          } else if (act3Cutscene >= 15.9) {
            const swingT = Math.min(1, (act3Cutscene - 15.9) / 0.85);
            armRaise = lerp(0.25, 1.05, smooth01(swingT));
          }

          if (csFade > 0.01) {
            drawTraveler(ctx, charX, charY, {
              armRaise,
              lean: crouch * 0.14,
              crouch,
              hasSatchel: true,
              hasLantern: false,
              alpha: csFade,
            });
          }

          // Helper fade bubble chat halus
          const bubbleAlpha = (tStart, tEnd) => {
            if (act3Cutscene < tStart || act3Cutscene > tEnd || isTransitioning)
              return 0;
            if (act3Cutscene < tStart + 0.45)
              return (act3Cutscene - tStart) / 0.45;
            if (act3Cutscene > tEnd - 0.45)
              return Math.max(0, (tEnd - act3Cutscene) / 0.45);
            return 1;
          };

          // Bubble 1 (3.0s - 6.2s)
          const b1 = bubbleAlpha(3.0, 6.2);
          if (b1 > 0.01) {
            drawSpeechBubble(
              ctx,
              charX,
              charY - 56,
              "Loh aku lupa bakar satu kertas lagi",
              b1,
            );
          }

          // Bubble 2 (6.7s - 9.7s)
          const b2 = bubbleAlpha(6.7, 9.7);
          if (b2 > 0.01) {
            drawSpeechBubble(
              ctx,
              charX,
              charY - 56,
              "Jadiin pesawat aja deh",
              b2,
            );
          }

          // Keterangan aksi saat karakter jongkok melipat kertas (10.1s - 13.1s)
          const actCapA = bubbleAlpha(10.1, 13.1);
          if (actCapA > 0.01) {
            ctx.save();
            ctx.globalAlpha = actCapA * 0.92;
            ctx.fillStyle = "rgba(254, 240, 138, 0.92)";
            ctx.font = 'italic 400 12px "Inter", sans-serif';
            ctx.textAlign = "center";
            const dots = ".".repeat(1 + (Math.floor(act3Cutscene * 2.5) % 3));
            ctx.fillText(`*melipat kertas${dots}*`, charX + 12, charY - 46);
            ctx.restore();
          }

          // Bubble 3 setelah berdiri (13.9s - 16.0s)
          const b3 = bubbleAlpha(13.9, 16.0);
          if (b3 > 0.01) {
            drawSpeechBubble(
              ctx,
              charX,
              charY - 56,
              "Terbanglah Airbus A380...",
              b3,
            );
          }

          // Visual kertas sebelum & selama dilipat di depan karakter
          const handX = charX + (16 + armRaise * 4) * 1.48;
          const handY = charY + 18 - (23 + armRaise * 9 - crouch * 8.5) * 1.48;

          if (foldT < 0.85) {
            ctx.save();
            ctx.globalAlpha =
              csFade *
              (foldT > 0.65 ? Math.max(0, 1 - (foldT - 0.65) / 0.2) : 1);
            const px = lerp(handX, charX + 28, crouch);
            const py = lerp(handY, charY + 4, crouch);
            ctx.translate(px, py);

            if (foldT === 0) {
              // Lembaran kertas utuh di genggaman tangan
              ctx.rotate(-0.12 + Math.sin(totalTime * 2.2) * 0.04);
              ctx.fillStyle = "#f8fafc";
              ctx.strokeStyle = "rgba(254, 240, 138, 0.78)";
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.roundRect(-8.5, -6, 17, 12, 1.5);
              ctx.fill();
              ctx.stroke();
            } else if (foldT < 0.4) {
              // Tahap 1 melipat: lipatan diagonal & garis lipatan emas
              const p1 = foldT / 0.4;
              ctx.fillStyle = "#f8fafc";
              ctx.strokeStyle = "rgba(254, 240, 138, 0.85)";
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.moveTo(-9 + p1 * 2, -6);
              ctx.lineTo(9, -6 + p1 * 5);
              ctx.lineTo(9, 6 - p1 * 3);
              ctx.lineTo(-9, 6);
              ctx.closePath();
              ctx.fill();
              ctx.stroke();
              ctx.setLineDash([2, 2]);
              ctx.beginPath();
              ctx.moveTo(-9, 0);
              ctx.lineTo(9, 0);
              ctx.stroke();
              ctx.setLineDash([]);
            } else {
              // Tahap 2 melipat: bentuk segitiga lipatan sayap pesawat
              const p2 = (foldT - 0.4) / 0.45;
              ctx.fillStyle = "#f1f5f9";
              ctx.strokeStyle = "rgba(254, 240, 138, 0.9)";
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.moveTo(-9, -4 + p2 * 2);
              ctx.lineTo(10, 0);
              ctx.lineTo(-8, 5 - p2 * 2);
              ctx.closePath();
              ctx.fill();
              ctx.stroke();
              ctx.beginPath();
              ctx.moveTo(-9, 0);
              ctx.lineTo(10, 0);
              ctx.stroke();
            }
            ctx.restore();
          }

          // Pesawat kertas POV samping selesai dilipat di tangan -> diterbangkan lurus ke kanan
          if (foldT >= 0.7) {
            const readyA = Math.min(1, (foldT - 0.7) / 0.25);
            const easeThrow = 1 - Math.pow(1 - throwT, 1.45);
            const startX = lerp(charX + 20, handX + 4, 1 - crouch);
            const startY = lerp(charY + 4, handY - 1, 1 - crouch);

            const px = throwT > 0 ? lerp(startX, w + 70, easeThrow) : startX;
            const py =
              throwT > 0
                ? startY - Math.sin(throwT * Math.PI) * 18 - throwT * 24
                : startY;
            const pScale =
              throwT > 0 ? lerp(0.95, 1.15, Math.min(1, throwT * 1.4)) : 0.95;
            const pAlpha =
              csFade *
              readyA *
              (throwT > 0.88 ? Math.max(0, 1 - (throwT - 0.88) / 0.12) : 1) *
              (isTransitioning ? Math.max(0, 1 - transProg * 0.4) : 1);
            const pAng = throwT > 0 ? lerp(-0.1, 0.03, throwT) : -0.06;

            if (
              throwT > 0.02 &&
              throwT < 0.92 &&
              Math.random() < 0.5 &&
              !isTransitioning
            ) {
              stardust.push({
                x: px - 12,
                y: py + rand(-2, 4),
                vx: rand(-38, -12),
                vy: rand(2, 18),
                a: 0.8,
                s: rand(1.0, 2.0),
              });
            }

            drawSideAirplane(ctx, px, py, pAng, pScale, pAlpha);
          }

          // Awan badai tipis mulai masuk perlahan dari atas saat pesawat terbang ke kanan
          if (throwT > 0.35) {
            const cloudA = ((throwT - 0.35) / 0.65) * 0.45 * bgFade;
            ctx.save();
            ctx.globalAlpha = cloudA;
            [
              { x: w * 0.25, y: lerp(-40, h * 0.16, throwT), r: 120 },
              { x: w * 0.78, y: lerp(-50, h * 0.22, throwT), r: 140 },
            ].forEach((cl) => {
              const cg = ctx.createRadialGradient(
                cl.x,
                cl.y,
                10,
                cl.x,
                cl.y,
                cl.r,
              );
              cg.addColorStop(0, "rgba(30, 41, 59, 0.85)");
              cg.addColorStop(1, "transparent");
              ctx.fillStyle = cg;
              ctx.beginPath();
              ctx.ellipse(
                cl.x,
                cl.y,
                cl.r * 1.4,
                cl.r * 0.55,
                0,
                0,
                Math.PI * 2,
              );
              ctx.fill();
            });
            ctx.restore();
          }
        }

        if (
          act3Done &&
          actTextFinished &&
          actTime > 10 &&
          act3Cutscene === 0 &&
          !isTransitioning
        ) {
          act3Cutscene = 0.01;
          airplane.x = cx - 44;
          airplane.y = h * 0.74 - 9;
          airplane.scale = 0.5;
          airplane.a = 0;
          airplane.ang = -0.15;
        }
        if (act3Cutscene >= 18.5 && !isTransitioning) {
          advanceAct(1200);
        }
      }

      function runAct4(dt) {
        const stageFade = getActFade(1.15, 1.35);
        const sc4 = getResponsiveScale();
        const act4Done = act4Alt >= 1500 || act4Cutscene > 0 || isTransitioning;
        act4HitTimer = Math.max(0, act4HitTimer - dt);
        act4RepairPulse = Math.max(0, act4RepairPulse - dt * 4);

        // Ketuk pesawat untuk melipat & memulihkan kondisi sayap yang rusak
        if (!act4Done && act4Cond < 100 && input.taps.length > 0) {
          for (let ti = 0; ti < input.taps.length; ti++) {
            const tp = input.taps[ti];
            if (Math.hypot(tp.x - airplane.x, tp.y - airplane.y) <= 84) {
              act4Cond = Math.min(100, act4Cond + 34);
              act4RepairPulse = 1;
              SFX.paperFold();
              for (let k = 0; k < 12; k++) {
                const ang = (k / 12) * Math.PI * 2;
                const spd = rand(40, 105);
                stardust.push({
                  x: airplane.x + rand(-8, 8),
                  y: airplane.y + rand(-8, 8),
                  vx: Math.cos(ang) * spd,
                  vy: Math.sin(ang) * spd,
                  a: 0.95,
                  s: rand(1.3, 2.5),
                  tw: rand(0, Math.PI * 2),
                });
              }
              if (act4Stalled && act4Cond >= 100) {
                act4Stalled = false;
              }
              break;
            }
          }
        }

        const condMul = 0.32 + 0.68 * (act4Cond / 100);
        act4Thrust = lerp(
          act4Thrust,
          !act4Stalled && input.isDown && !act4Done ? 1 : 0,
          dt * 5.0,
        );
        const speedMul = (act4HitTimer > 0 ? 0.35 : 1) * condMul;
        if (!act4Stalled && !act4Done) {
          act4Alt = Math.min(
            1500,
            act4Alt +
              (act4Thrust > 0.08 ? act4Thrust * 240 * speedMul : 0) * dt,
          );
          // Terpaan angin kencang saat melaju perlahan mengikis lipatan pesawat
          if (act4Alt < 1500 && act4Thrust > 0.12) {
            act4Cond = Math.max(0, act4Cond - (0.55 + act4Thrust * 2.1) * dt);
            if (act4Cond <= 0) {
              act4Stalled = true;
            }
          }
        }

        // Getaran kamera seluruh layar saat tabrakan & getar kecepatan saat melaju
        const impactShake =
          act4HitTimer > 0 ? Math.pow(act4HitTimer / 0.95, 1.4) * 20 : 0;
        const speedShake = act4Thrust * (3.6 + (1 - act4Cond / 100) * 3.5);
        const camShake = Math.max(impactShake, speedShake);
        const camSx = (Math.random() - 0.5) * camShake;
        const camSy = (Math.random() - 0.5) * camShake;
        const camZoom = 1 + act4Thrust * 0.045;

        ctx.save();
        ctx.translate(cx + camSx, cy + camSy);
        ctx.scale(camZoom, camZoom);
        ctx.translate(-cx, -cy);

        ctx.save();
        ctx.globalAlpha = stageFade;
        clouds.forEach((c, i) => {
          c.x += c.vx * dt;
          c.y += (c.vy + act4Thrust * 680) * dt;
          c.draw(ctx, 0.45);
          if (c.y > h + 220) {
            const nc = new VolumetricCloud(false);
            nc.s *= 1.38 * sc4;
            clouds.splice(i, 1, nc);
          }
        });

        // Awan badai gelap volumetrik besar dengan kilat di dalamnya
        act4Hazards.forEach((hz, idx) => {
          hz.y += ((act4Stalled ? 55 : 175) + act4Thrust * 620) * dt;
          if (!act4Stalled) {
            hz.x += (hz.vx || 0) * dt;
            if (hz.x < w * 0.1 || hz.x > w * 0.9) hz.vx *= -1;
          }
          if (hz.y > h + 180 && !act4Done) {
            hz.y = rand(-380, -140);
            hz.x =
              idx % 2 === 0 ? cx + rand(-110, 110) : rand(w * 0.12, w * 0.88);
            hz.vx = rand(-28, 28);
            hz.hit = false;
          }

          ctx.save();
          ctx.translate(hz.x, hz.y);
          ctx.scale(1.24, 0.76);
          hz.puffs.forEach((p) => {
            const g = ctx.createRadialGradient(
              p.dx,
              p.dy - 6,
              3,
              p.dx,
              p.dy,
              p.r,
            );
            if (p.top) {
              g.addColorStop(0, "rgba(71, 85, 115, 0.78)");
              g.addColorStop(0.5, "rgba(30, 41, 59, 0.46)");
              g.addColorStop(1, "transparent");
            } else {
              g.addColorStop(0, "rgba(10, 15, 28, 0.92)");
              g.addColorStop(0.55, "rgba(15, 23, 42, 0.6)");
              g.addColorStop(1, "transparent");
            }
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(p.dx, p.dy, p.r, 0, Math.PI * 2);
            ctx.fill();
          });

          // Kilatan petir lembut di inti awan badai
          const flash = Math.sin(totalTime * 10 + hz.phase);
          if (flash > 0.82) {
            const lAlpha = (flash - 0.82) / 0.18;
            const lg = ctx.createRadialGradient(0, 0, 2, 0, 0, hz.r * 0.9);
            lg.addColorStop(0, `rgba(196, 181, 253, ${0.46 * lAlpha})`);
            lg.addColorStop(1, "transparent");
            ctx.fillStyle = lg;
            ctx.beginPath();
            ctx.arc(0, 0, hz.r * 0.9, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = `rgba(221, 214, 254, ${0.88 * lAlpha})`;
            ctx.lineWidth = 1.8;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(-6, -16);
            ctx.lineTo(4, -2);
            ctx.lineTo(-4, 4);
            ctx.lineTo(7, 22);
            ctx.stroke();
          }
          ctx.restore();

          if (
            !act4Stalled &&
            !hz.hit &&
            !act4Done &&
            act4HitTimer <= 0 &&
            Math.hypot(hz.x - airplane.x, hz.y - airplane.y) < hz.r + 14 * sc4
          ) {
            hz.hit = true;
            act4HitTimer = 0.95;
            act4Cond = Math.max(0, act4Cond - 20);
            if (act4Cond <= 0) {
              act4Stalled = true;
            }
            shockwaves.push({
              x: airplane.x,
              y: airplane.y - 12,
              r: 12,
              a: 0.78,
            });
            for (let k = 0; k < 14; k++) {
              act4Scraps.push({
                x: airplane.x + rand(-24, 24),
                y: airplane.y + rand(-14, 14),
                vx: rand(-175, 175),
                vy: rand(65, 240),
                rot: rand(0, Math.PI * 2),
                rs: rand(-10, 10),
                s: rand(4, 9.5),
                a: 0.95,
                smoke: false,
              });
            }
            for (let k = 0; k < 10; k++) {
              act4Scraps.push({
                x: airplane.x + rand(-18, 18),
                y: airplane.y + rand(-10, 14),
                vx: rand(-65, 65),
                vy: rand(40, 150),
                rot: 0,
                rs: 0,
                s: rand(9, 18),
                a: 0.55,
                smoke: true,
              });
            }
            SFX.paperTear();
            SFX.thunderHit();
          }
        });

        // Garis kecepatan angin dramatis mengalir cepat
        speedLines.forEach((sl) => {
          sl.y += sl.spd * (0.3 + act4Thrust * 3.2) * dt;
          if (sl.y > h + 60) {
            sl.y = rand(-180, -30);
            sl.x = rand(0, w);
          }
          const alpha = sl.a * (0.12 + act4Thrust * 0.95);
          if (alpha > 0.03) {
            const sg = ctx.createLinearGradient(
              sl.x,
              sl.y,
              sl.x,
              sl.y + sl.len * (1 + act4Thrust * 0.65),
            );
            sg.addColorStop(0, "transparent");
            sg.addColorStop(0.5, `rgba(224, 242, 254, ${alpha})`);
            sg.addColorStop(1, "transparent");
            ctx.strokeStyle = sg;
            ctx.lineWidth = 1.2 + act4Thrust * 0.8;
            ctx.beginPath();
            ctx.moveTo(sl.x, sl.y);
            ctx.lineTo(sl.x, sl.y + sl.len * (1 + act4Thrust * 0.65));
            ctx.stroke();
          }
        });

        // Gelombang kejut tabrakan awan
        for (let i = shockwaves.length - 1; i >= 0; i--) {
          const sw = shockwaves[i];
          sw.r += 220 * dt;
          sw.a -= dt * 1.9;
          if (sw.a <= 0) shockwaves.splice(i, 1);
          else {
            ctx.strokeStyle = `rgba(221, 214, 254, ${sw.a})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        ctx.restore();

        if (!isTransitioning) {
          airplane.a = Math.min(1, airplane.a + dt * 1.6);
          airplane.scale = lerp(airplane.scale, sc4, dt * 4);
          // Pesawat terkunci di tengah agar perjuangan menembus badai terasa langsung
          act4PlaneX = lerp(act4PlaneX, cx, dt * 8);
          const hoverY = act4Stalled
            ? h * 0.76 + Math.sin(totalTime * 5) * 3
            : lerp(h * 0.77, h * 0.67, act4Thrust);
          airplane.update(dt, act4PlaneX, hoverY, !act4Stalled);

          // Efek arus udara / shock-cone dramatis di depan sayap saat melaju kencang
          if (act4Thrust > 0.25 && !act4Stalled) {
            ctx.save();
            ctx.translate(airplane.x, airplane.y);
            ctx.scale(sc4, sc4);
            ctx.strokeStyle = `rgba(254, 249, 195, ${(act4Thrust - 0.2) * 0.36})`;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(-48, 22);
            ctx.quadraticCurveTo(0, -68, 48, 22);
            ctx.stroke();
            ctx.strokeStyle = `rgba(186, 230, 253, ${(act4Thrust - 0.2) * 0.28})`;
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(-62, 34);
            ctx.quadraticCurveTo(0, -82, 62, 34);
            ctx.stroke();
            ctx.restore();
          }

          airplane.draw(ctx);

          // Penanda kondisi & ajakan ketuk pesawat saat rusak / mogok
          if (act4Stalled) {
            const pulseR = (52 + Math.sin(totalTime * 6) * 5) * sc4;
            ctx.save();
            ctx.strokeStyle = "rgba(251, 113, 133, 0.72)";
            ctx.lineWidth = 1.8;
            ctx.setLineDash([5, 5]);
            ctx.beginPath();
            ctx.arc(airplane.x, airplane.y, pulseR, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);

            const tapsNeeded = Math.ceil((100 - act4Cond) / 34);
            ctx.fillStyle = "rgba(254, 226, 226, 0.95)";
            ctx.font = '500 11px "Inter", sans-serif';
            ctx.textAlign = "center";
            ctx.fillText(
              `SAYAP KUSUT — KETUK PESAWAT (${3 - tapsNeeded}/3)`,
              airplane.x,
              airplane.y - 62 * sc4,
            );
            ctx.restore();
          } else if (act4Cond < 100) {
            ctx.save();
            const barW = 54 * Math.max(0.75, sc4);
            const barX = airplane.x - barW / 2;
            const barY = airplane.y + 42 * sc4;
            ctx.fillStyle = "rgba(15, 23, 42, 0.55)";
            ctx.fillRect(barX, barY, barW, 4);
            ctx.fillStyle =
              act4Cond > 50
                ? "rgba(253, 230, 138, 0.85)"
                : "rgba(251, 146, 60, 0.92)";
            ctx.fillRect(barX, barY, barW * (act4Cond / 100), 4);
            if (act4Cond <= 50) {
              ctx.fillStyle = "rgba(254, 243, 199, 0.78)";
              ctx.font = '400 10px "Inter", sans-serif';
              ctx.textAlign = "center";
              ctx.fillText(
                "Ketuk pesawat untuk rapikan",
                airplane.x,
                barY + 16,
              );
            }
            ctx.restore();
          }
        } else {
          // Pesawat menembus awan ke posisi fajar Babak 5 tanpa menghilang
          airplane.a = Math.min(1, airplane.a + dt * 1.6);
          airplane.update(dt, cx, h * 0.68);
          airplane.draw(ctx);
        }

        // Sobekan kertas & kepulan asap kerusakan beterbangan di belakang pesawat
        if (!act4Done && !act4Stalled && act4Cond < 65 && act4Thrust > 0.25) {
          if (Math.random() < (1 - act4Cond / 100) * 0.28) {
            act4Scraps.push({
              x: airplane.x + rand(-24, 24),
              y: airplane.y + rand(8, 26),
              vx: rand(-35, 35),
              vy: rand(140, 260),
              rot: rand(0, Math.PI * 2),
              rs: rand(-8, 8),
              s: rand(3, 6.5),
              a: 0.75,
              smoke: Math.random() < 0.45,
            });
          }
        }
        for (let i = act4Scraps.length - 1; i >= 0; i--) {
          const sc = act4Scraps[i];
          sc.x += sc.vx * dt;
          sc.y += (sc.vy + act4Thrust * 170) * dt;
          sc.rot += sc.rs * dt;
          sc.a -= dt * (sc.smoke ? 0.9 : 1.05);
          if (sc.a <= 0 || sc.y > h + 40) {
            act4Scraps.splice(i, 1);
            continue;
          }
          ctx.save();
          ctx.translate(sc.x, sc.y);
          ctx.globalAlpha = sc.a;
          if (sc.smoke) {
            const smg = ctx.createRadialGradient(0, 0, 1, 0, 0, sc.s);
            smg.addColorStop(0, "rgba(71, 85, 105, 0.65)");
            smg.addColorStop(1, "transparent");
            ctx.fillStyle = smg;
            ctx.beginPath();
            ctx.arc(0, 0, sc.s, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.rotate(sc.rot);
            ctx.fillStyle = "#e2e8f0";
            ctx.beginPath();
            ctx.moveTo(-sc.s * 0.6, -sc.s * 0.4);
            ctx.lineTo(sc.s * 0.7, -sc.s * 0.15);
            ctx.lineTo(sc.s * 0.1, sc.s * 0.6);
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();
        }

        drawStardustList(dt, 1.2);

        // Kilatan vignette tepi merah-ungu & kejut sesaat setelah menabrak awan
        if (act4HitTimer > 0.25) {
          const hitA = (act4HitTimer - 0.25) / 0.6;
          const vg = ctx.createRadialGradient(
            cx,
            cy,
            Math.min(w, h) * 0.25,
            cx,
            cy,
            Math.max(w, h) * 0.75,
          );
          vg.addColorStop(0, "transparent");
          vg.addColorStop(1, `rgba(244, 63, 94, ${0.32 * hitA})`);
          ctx.fillStyle = vg;
          ctx.fillRect(0, 0, w, h);
        }
        ctx.restore();

        // Jembatan visual Babak 4 -> 5: badai mereda menuju langit malam cerah
        if (act4Cutscene > 0) {
          act4Cutscene += dt;
          const clearT = Math.min(1, act4Cutscene / 1.4);
          const clearFade = clearT * stageFade;
          const nightClearG = ctx.createLinearGradient(0, h * 0.25, 0, h);
          nightClearG.addColorStop(0, "transparent");
          nightClearG.addColorStop(
            0.55,
            `rgba(56, 189, 248, ${0.12 * clearFade})`,
          );
          nightClearG.addColorStop(
            1,
            `rgba(99, 102, 241, ${0.18 * clearFade})`,
          );
          ctx.fillStyle = nightClearG;
          ctx.fillRect(0, h * 0.25, w, h * 0.75);
          uiStatus.classList.remove("visible");
        } else {
          setStatus(
            `KETINGGIAN: ${Math.floor(act4Alt)} / 1500 M  •  KONDISI: ${Math.ceil(act4Cond)}%`,
          );
        }
        if (
          act4Alt >= 1500 &&
          !act4Stalled &&
          actTextFinished &&
          act4Cutscene === 0 &&
          !isTransitioning
        ) {
          act4Cutscene = 0.01;
        }
        if (act4Cutscene >= 1.4 && !isTransitioning) {
          advanceAct(1400);
        }
      }

      function runAct5(dt) {
        const stageFade = getActFade(1.2, 1.35);

        // Langit malam indah yang cerah setelah badai — Bima Sakti lembut, bintang berkelip, bulan purnama tenang, & awan tipis
        const horizonY = h * 0.84;
        const moonX = cx + Math.min(w * 0.28, 250);
        const moonY = Math.max(82, h * 0.22);
        const moonR = Math.max(24, Math.min(w, h) * 0.048);

        ctx.save();
        ctx.globalAlpha = stageFade;

        // 1. Pendar lembut Bima Sakti / malam cerah di langit atas-tengah
        const nightAura = ctx.createRadialGradient(
          cx * 0.9,
          h * 0.35,
          20,
          cx * 0.9,
          h * 0.35,
          Math.max(w, h) * 0.72,
        );
        nightAura.addColorStop(0, "rgba(99, 102, 241, 0.14)");
        nightAura.addColorStop(0.45, "rgba(56, 189, 248, 0.08)");
        nightAura.addColorStop(1, "transparent");
        ctx.fillStyle = nightAura;
        ctx.fillRect(0, 0, w, h);

        // 2. Bintang-bintang malam cerah berkelip halus
        for (let i = 0; i < 95; i++) {
          const sx = (((i * 7919 + 104729) % 10000) / 10000) * w;
          const sy = (((i * 6271 + 31337) % 10000) / 10000) * (horizonY - 12);
          const sr = 0.6 + ((i * 17) % 10) * 0.14;
          const twinkle =
            0.4 + 0.6 * Math.sin(totalTime * (1.0 + (i % 5) * 0.32) + i * 1.7);
          const tint =
            i % 7 === 0
              ? "254, 243, 199"
              : i % 4 === 0
                ? "191, 219, 254"
                : "248, 250, 252";
          ctx.fillStyle = `rgba(${tint}, ${(0.34 + (i % 4) * 0.15) * twinkle})`;
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.fill();

          if (i % 13 === 0) {
            const sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, sr * 4.5);
            sg.addColorStop(0, `rgba(${tint}, ${0.3 * twinkle})`);
            sg.addColorStop(1, "transparent");
            ctx.fillStyle = sg;
            ctx.beginPath();
            ctx.arc(sx, sy, sr * 4.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Bintang jatuh tipis sesekali
        const shootCycle = totalTime % 8.5;
        if (shootCycle < 0.7) {
          const st = shootCycle / 0.7;
          const sx0 = w * 0.72 - st * w * 0.24;
          const sy0 = h * 0.16 + st * h * 0.14;
          const sa = Math.sin(st * Math.PI) * 0.55;
          const sg = ctx.createLinearGradient(sx0, sy0, sx0 + 44, sy0 - 24);
          sg.addColorStop(0, `rgba(255, 251, 235, ${sa})`);
          sg.addColorStop(1, "transparent");
          ctx.strokeStyle = sg;
          ctx.lineWidth = 1.5;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(sx0, sy0);
          ctx.lineTo(sx0 + 44, sy0 - 24);
          ctx.stroke();
        }

        // 3. Bulan purnama cerah dengan halo perak lembut
        const moonHalo = ctx.createRadialGradient(
          moonX,
          moonY,
          moonR * 0.5,
          moonX,
          moonY,
          moonR * 4.8,
        );
        moonHalo.addColorStop(0, "rgba(226, 232, 240, 0.24)");
        moonHalo.addColorStop(0.35, "rgba(186, 230, 253, 0.1)");
        moonHalo.addColorStop(1, "transparent");
        ctx.fillStyle = moonHalo;
        ctx.beginPath();
        ctx.arc(moonX, moonY, moonR * 4.8, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.beginPath();
        ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
        ctx.clip();
        const moonDisc = ctx.createRadialGradient(
          moonX - moonR * 0.25,
          moonY - moonR * 0.25,
          moonR * 0.1,
          moonX + moonR * 0.15,
          moonY + moonR * 0.15,
          moonR * 1.25,
        );
        moonDisc.addColorStop(0, "rgba(255, 253, 242, 0.98)");
        moonDisc.addColorStop(0.6, "rgba(241, 245, 249, 0.94)");
        moonDisc.addColorStop(1, "rgba(186, 198, 216, 0.88)");
        ctx.fillStyle = moonDisc;
        ctx.fillRect(moonX - moonR, moonY - moonR, moonR * 2, moonR * 2);
        ctx.restore();

        // 4. Awan malam tipis bercahaya bulan (cirrus lembut, tidak gelap)
        [
          { xBase: 0.12, y: 0.24, cw: 250, ch: 18, spd: 4.5, a: 0.24 },
          { xBase: 0.48, y: 0.18, cw: 300, ch: 16, spd: 3.2, a: 0.2 },
          { xBase: 0.78, y: 0.29, cw: 230, ch: 20, spd: 4.0, a: 0.22 },
        ].forEach((cc) => {
          const cx2 = ((w * cc.xBase + totalTime * cc.spd) % (w + 380)) - 190;
          const cy2 = h * cc.y;
          ctx.save();
          ctx.translate(cx2, cy2);
          ctx.globalAlpha = stageFade * cc.a;
          const cg = ctx.createLinearGradient(-cc.cw * 0.5, 0, cc.cw * 0.5, 0);
          cg.addColorStop(0, "transparent");
          cg.addColorStop(0.3, "rgba(191, 219, 254, 0.48)");
          cg.addColorStop(0.65, "rgba(226, 232, 240, 0.58)");
          cg.addColorStop(1, "transparent");
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.moveTo(-cc.cw * 0.5, 0);
          ctx.bezierCurveTo(
            -cc.cw * 0.2,
            -cc.ch,
            cc.cw * 0.2,
            -cc.ch * 0.7,
            cc.cw * 0.5,
            0,
          );
          ctx.bezierCurveTo(
            cc.cw * 0.2,
            cc.ch * 0.5,
            -cc.cw * 0.2,
            cc.ch * 0.6,
            -cc.cw * 0.5,
            0,
          );
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        });

        // 5. Siluet perbukitan malam tenang di cakrawala bawah
        const ridgeG = ctx.createLinearGradient(0, horizonY - 18, 0, h);
        ridgeG.addColorStop(0, "rgba(18, 28, 56, 0.86)");
        ridgeG.addColorStop(0.45, "rgba(10, 17, 38, 0.95)");
        ridgeG.addColorStop(1, "rgba(6, 10, 22, 1.0)");
        ctx.globalAlpha = stageFade;
        ctx.fillStyle = ridgeG;
        ctx.beginPath();
        ctx.moveTo(0, h);
        ctx.lineTo(0, horizonY + 10);
        ctx.bezierCurveTo(
          w * 0.16,
          horizonY - 16,
          w * 0.32,
          horizonY + 12,
          w * 0.48,
          horizonY + 2,
        );
        ctx.bezierCurveTo(
          w * 0.65,
          horizonY - 10,
          w * 0.82,
          horizonY + 18,
          w,
          horizonY - 4,
        );
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fill();

        const rimGlow = ctx.createLinearGradient(
          0,
          horizonY - 20,
          0,
          horizonY + 18,
        );
        rimGlow.addColorStop(0, "transparent");
        rimGlow.addColorStop(0.45, "rgba(147, 197, 253, 0.16)");
        rimGlow.addColorStop(1, "transparent");
        ctx.fillStyle = rimGlow;
        ctx.fillRect(0, horizonY - 20, w, 38);

        ctx.restore();

        const sc5 = getResponsiveScale();
        const act5Leaving = act5Cutscene > 0 || isTransitioning;
        if (!act5Leaving) {
          airplane.a = Math.min(1, airplane.a + dt * 1.6);
          airplane.scale = lerp(airplane.scale, sc5, dt * 4);
        }
        if (act5Leaving) {
          act5Cutscene += dt;
          airplane.y -= (340 + act5Cutscene * 520) * dt;
          airplane.x = lerp(airplane.x, cx, dt * 1.8);
          airplane.bank = lerp(airplane.bank, 0, dt * 8);
          airplane.pitch = lerp(airplane.pitch, -0.28, dt * 6);
          airplane.scale = lerp(airplane.scale, 0.68 * sc5, dt * 2.2);
          if (airplane.y < h * 0.16) {
            airplane.a = Math.max(0, airplane.a - dt * 3.4);
          }
          airplane.trailL.push({
            x: airplane.x - 16 * airplane.scale,
            y: airplane.y + 18 * airplane.scale,
          });
          airplane.trailR.push({
            x: airplane.x + 16 * airplane.scale,
            y: airplane.y + 18 * airplane.scale,
          });
          if (airplane.trailL.length > 26) airplane.trailL.shift();
          if (airplane.trailR.length > 26) airplane.trailR.shift();
        } else {
          const tx = input.isDown || input.hasInteracted ? input.x : cx;
          const ty =
            input.isDown || input.hasInteracted
              ? Math.max(h * 0.4, input.y)
              : h * 0.7;
          airplane.update(dt, tx, ty);
        }

        if (!act5Leaving && Math.random() < 0.032 && orbs.length < 5)
          orbs.push(new LightOrb(0));

        orbs.forEach((o) => {
          o.delay -= dt;
          if (o.delay > 0) return;
          if (o.collected) {
            o.a -= dt * 3;
            o.draw(ctx);
            return;
          }
          if (act5Leaving) {
            o.a = Math.max(0, o.a - dt * 1.8);
          }
          o.y += o.vy * dt;
          o.sway += dt * 1.8;
          o.x += Math.sin(o.sway) * 28 * dt;
          o.draw(ctx);
          if (
            !act5Leaving &&
            !o.collected &&
            Math.hypot(o.x - airplane.x, o.y - airplane.y) <
              50 * Math.max(0.76, sc5)
          ) {
            o.collected = true;
            act5Caught++;
            SFX.orbCatch(act5Caught);
            for (let k = 0; k < 20; k++) {
              const ang = (k / 20) * Math.PI * 2,
                spd = rand(30, 80) * sc5;
              stardust.push({
                x: o.x,
                y: o.y,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                a: 1,
                s: rand(1.5, 3) * Math.max(0.72, sc5),
              });
            }
          }
        });
        for (let i = orbs.length - 1; i >= 0; i--) {
          if (
            orbs[i].y > h + 50 ||
            orbs[i].a <= 0 ||
            (orbs[i].collected && orbs[i].a <= 0)
          )
            orbs.splice(i, 1);
        }
        airplane.draw(ctx);
        drawStardustList(dt, 1.2);

        if (!act5Leaving) {
          setStatus(`PARTIKEL CAHAYA: ${Math.min(act5Caught, 10)} / 10`);
        } else {
          uiStatus.classList.remove("visible");
        }
        if (
          act5Caught >= 10 &&
          actTextFinished &&
          actTime > 10 &&
          act5Cutscene === 0 &&
          !isTransitioning
        ) {
          act5Cutscene = 0.01;
        }
        if (
          act5Cutscene > 0 &&
          (airplane.y < -60 || airplane.a <= 0.01 || act5Cutscene >= 1.6) &&
          !isTransitioning
        ) {
          advanceAct(1400);
        }
      }

      function distPointToSegment(px, py, x1, y1, x2, y2) {
        const dx = x2 - x1,
          dy = y2 - y1;
        const lenSq = dx * dx + dy * dy;
        if (lenSq === 0) return Math.hypot(px - x1, py - y1);
        const t = Math.max(
          0,
          Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq),
        );
        return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
      }

      function stampBrushStroke(
        targetCtx,
        prevPt,
        x,
        y,
        radius,
        midAlpha = 0.85,
      ) {
        targetCtx.globalCompositeOperation = "source-over";
        const sx = prevPt ? prevPt.x : x;
        const sy = prevPt ? prevPt.y : y;
        const dist = Math.hypot(x - sx, y - sy);
        const step = Math.max(6, radius * 0.3);
        const steps = Math.max(1, Math.ceil(dist / step));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const px = lerp(sx, x, t);
          const py = lerp(sy, y, t);
          const g = targetCtx.createRadialGradient(px, py, 0, px, py, radius);
          g.addColorStop(0, "rgba(255,255,255,1)");
          g.addColorStop(0.5, `rgba(255,255,255,${midAlpha})`);
          g.addColorStop(1, "rgba(255,255,255,0)");
          targetCtx.fillStyle = g;
          targetCtx.beginPath();
          targetCtx.arc(px, py, radius, 0, Math.PI * 2);
          targetCtx.fill();
        }
        return { x, y };
      }

      function act6HillY(x) {
        const nx = (x - cx) / Math.max(w * 0.5, 1);
        return h * 0.72 - Math.cos(nx * Math.PI * 0.5) * 26;
      }

      // Visual bunga & hewan dari Fella's Garden
      function drawGardenFlower(targetCtx, fx, fy, opts) {
        const {
          petalColor = "#EDA4BD",
          centerColor = "#F7CE68",
          innerDotColor = "#DF5645",
          stemColor = "#3A6A37",
          type = "daisy",
          scale = 1,
          hasSecondLeaf = true,
        } = opts;

        targetCtx.save();
        targetCtx.translate(fx, fy);
        targetCtx.scale(scale, scale);
        targetCtx.lineCap = "round";
        targetCtx.lineJoin = "round";

        // 1. Batang & daun kecil
        targetCtx.strokeStyle = stemColor;
        targetCtx.lineWidth = 4;
        targetCtx.beginPath();
        targetCtx.moveTo(0, 4);
        targetCtx.quadraticCurveTo(5, 22, -2, 38);
        targetCtx.stroke();

        targetCtx.beginPath();
        targetCtx.moveTo(1, 24);
        targetCtx.quadraticCurveTo(14, 17, 16, 22);
        targetCtx.quadraticCurveTo(9, 28, 1, 26);
        targetCtx.fillStyle = stemColor;
        targetCtx.fill();

        if (hasSecondLeaf) {
          targetCtx.beginPath();
          targetCtx.moveTo(-1, 28);
          targetCtx.quadraticCurveTo(-13, 22, -14, 27);
          targetCtx.quadraticCurveTo(-8, 32, -1, 30);
          targetCtx.fill();
        }

        // 2. Kepala bunga sesuai tipe Fella's Garden
        if (type === "daisy") {
          const petals = 6;
          targetCtx.fillStyle = petalColor;
          for (let i = 0; i < petals; i++) {
            const ang = (i / petals) * Math.PI * 2;
            targetCtx.beginPath();
            targetCtx.arc(
              Math.cos(ang) * 12,
              Math.sin(ang) * 12,
              8.5,
              0,
              Math.PI * 2,
            );
            targetCtx.fill();
          }
          targetCtx.fillStyle = centerColor;
          targetCtx.beginPath();
          targetCtx.arc(0, 0, 8.5, 0, Math.PI * 2);
          targetCtx.fill();
          targetCtx.fillStyle = innerDotColor;
          targetCtx.beginPath();
          targetCtx.arc(0, 0, 4, 0, Math.PI * 2);
          targetCtx.fill();
        } else if (type === "outline_daisy") {
          const petals = 6;
          targetCtx.strokeStyle = petalColor;
          targetCtx.lineWidth = 3.2;
          for (let i = 0; i < petals; i++) {
            const ang = (i / petals) * Math.PI * 2;
            targetCtx.beginPath();
            targetCtx.arc(
              Math.cos(ang) * 11,
              Math.sin(ang) * 11,
              6.5,
              0,
              Math.PI * 2,
            );
            targetCtx.stroke();
          }
          targetCtx.fillStyle = centerColor;
          targetCtx.beginPath();
          targetCtx.arc(0, 0, 5.5, 0, Math.PI * 2);
          targetCtx.fill();
        } else if (type === "tulip") {
          targetCtx.fillStyle = petalColor;
          targetCtx.beginPath();
          targetCtx.moveTo(-14, 2);
          targetCtx.quadraticCurveTo(-16, -18, -7, -16);
          targetCtx.quadraticCurveTo(-3, -8, 0, -19);
          targetCtx.quadraticCurveTo(3, -8, 7, -16);
          targetCtx.quadraticCurveTo(16, -18, 14, 2);
          targetCtx.quadraticCurveTo(0, 12, -14, 2);
          targetCtx.closePath();
          targetCtx.fill();
          targetCtx.strokeStyle = centerColor;
          targetCtx.lineWidth = 2.2;
          targetCtx.beginPath();
          targetCtx.moveTo(-4, 0);
          targetCtx.lineTo(-5, -9);
          targetCtx.moveTo(4, 0);
          targetCtx.lineTo(5, -9);
          targetCtx.stroke();
        } else if (type === "poppy") {
          targetCtx.fillStyle = petalColor;
          for (let i = 0; i < 5; i++) {
            const ang = (i / 5) * Math.PI * 2;
            targetCtx.beginPath();
            targetCtx.arc(
              Math.cos(ang) * 7,
              Math.sin(ang) * 7,
              10,
              0,
              Math.PI * 2,
            );
            targetCtx.fill();
          }
          targetCtx.fillStyle = centerColor;
          targetCtx.beginPath();
          targetCtx.arc(0, 0, 9.5, 0, Math.PI * 2);
          targetCtx.fill();
          targetCtx.fillStyle = innerDotColor;
          targetCtx.beginPath();
          targetCtx.arc(0, 0, 4.5, 0, Math.PI * 2);
          targetCtx.fill();
        } else if (type === "rosebud") {
          targetCtx.fillStyle = petalColor;
          targetCtx.beginPath();
          targetCtx.arc(0, -3, 11, 0, Math.PI * 2);
          targetCtx.fill();
          targetCtx.strokeStyle = centerColor;
          targetCtx.lineWidth = 2.6;
          targetCtx.beginPath();
          targetCtx.arc(0, -4, 6, 0.2, Math.PI * 1.85);
          targetCtx.stroke();
        } else {
          const offsets = [
            [-9, -6],
            [9, -5],
            [0, -14],
          ];
          for (const [ox, oy] of offsets) {
            targetCtx.strokeStyle = stemColor;
            targetCtx.lineWidth = 2.2;
            targetCtx.beginPath();
            targetCtx.moveTo(0, 8);
            targetCtx.lineTo(ox, oy);
            targetCtx.stroke();
            targetCtx.fillStyle = petalColor;
            for (let p = 0; p < 4; p++) {
              const a = (p / 4) * Math.PI * 2 + 0.4;
              targetCtx.beginPath();
              targetCtx.ellipse(
                ox + Math.cos(a) * 5,
                oy + Math.sin(a) * 5,
                4.5,
                2.3,
                a,
                0,
                Math.PI * 2,
              );
              targetCtx.fill();
            }
            targetCtx.fillStyle = centerColor;
            targetCtx.beginPath();
            targetCtx.arc(ox, oy, 2.2, 0, Math.PI * 2);
            targetCtx.fill();
          }
        }
        targetCtx.restore();
      }

      function drawGardenCat(ctx, a, now) {
        ctx.save();
        ctx.translate(a.x, a.y);
        const sc = a.scale || 1;
        ctx.scale(sc, sc);
        ctx.fillStyle = "rgba(10, 20, 12, 0.28)";
        ctx.beginPath();
        ctx.ellipse(0, 2, 17, 5.5, 0, 0, Math.PI * 2);
        ctx.fill();

        const isSleeping = a.state === "sleeping";
        const sleepBreath = isSleeping ? Math.sin(now * 0.003) * 0.7 : 0;
        const walkHop =
          a.state === "walking" ? Math.abs(Math.sin(a.hopPhase || 0)) * 3.5 : 0;
        ctx.translate(0, -walkHop + (isSleeping ? 1.6 + sleepBreath : 0));
        if (isSleeping) ctx.scale(1.04, 0.93);
        if (a.facingLeft) ctx.scale(-1, 1);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        const variant = a.variant || "ginger";
        let bodyColor = "#FBBF24",
          bellyColor = "#FFFDF0",
          strokeColor = "#2B3B24",
          earInnerColor = "#FBCFE8",
          eyeColor = "#232B2B",
          noseColor = "#F472B6";
        if (variant === "black") {
          bodyColor = "#2D3142";
          bellyColor = "#3F4458";
          strokeColor = "#181924";
          earInnerColor = "#4F5D75";
          eyeColor = "#10B981";
        } else if (variant === "calico") {
          bodyColor = "#FFFFFF";
          bellyColor = "#FFFDF0";
          strokeColor = "#2B3B24";
          earInnerColor = "#FBCFE8";
        } else if (variant === "sakura") {
          bodyColor = "#FBCFE8";
          bellyColor = "#FFF5F8";
          strokeColor = "#9D174D";
          earInnerColor = "#F472B6";
          eyeColor = "#DB2777";
        }
        const outlineWidth = 2.0;

        // Tail
        const tailWag = Math.sin(a.tailPhase || 0) * 0.25;
        ctx.save();
        ctx.translate(-10, -7);
        ctx.rotate(tailWag);
        ctx.lineWidth = outlineWidth + 2.5;
        ctx.strokeStyle = variant === "calico" ? "#E68A00" : bodyColor;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(-6, -4, -10, -12);
        ctx.quadraticCurveTo(-14, -18, -8, -20);
        ctx.stroke();
        ctx.lineWidth = outlineWidth;
        ctx.strokeStyle = strokeColor;
        ctx.stroke();
        ctx.restore();

        // Back Paw & Body
        ctx.fillStyle = bodyColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = outlineWidth;
        ctx.beginPath();
        ctx.ellipse(-7, -2, 6, 4.2, -0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(0, -9, 13.5, 10.5, -0.05, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        if (variant === "calico") {
          ctx.fillStyle = "#E68A00";
          ctx.beginPath();
          ctx.ellipse(-4, -13, 6, 4.5, -0.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#374151";
          ctx.beginPath();
          ctx.ellipse(3, -14, 4.5, 4, 0.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = bellyColor;
        ctx.beginPath();
        ctx.ellipse(3, -7.5, 7, 7, 0, 0, Math.PI * 2);
        ctx.fill();

        // Front Paws
        const legSwing =
          a.state === "walking" ? Math.sin(a.hopPhase || 0) * 3.5 : 0;
        ctx.fillStyle = variant === "black" ? "#FFFFFF" : bellyColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = outlineWidth;
        ctx.beginPath();
        ctx.ellipse(5 + legSwing, -1.2, 3.5, 3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(10 - legSwing, -1.2, 3.5, 3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Head & Ears
        ctx.fillStyle = bodyColor;
        ctx.beginPath();
        ctx.ellipse(8, -17.5, 10.5, 9.5, 0.05, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (variant === "calico") {
          ctx.fillStyle = "#E68A00";
          ctx.beginPath();
          ctx.ellipse(12, -22, 5, 4, 0.3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.beginPath();
        ctx.moveTo(1.5, -21.5);
        ctx.quadraticCurveTo(3, -29, 6.5, -28.5);
        ctx.quadraticCurveTo(8.5, -24, 10, -22.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = earInnerColor;
        ctx.beginPath();
        ctx.moveTo(3, -22.5);
        ctx.lineTo(6, -27);
        ctx.lineTo(8.5, -23);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = variant === "calico" ? "#E68A00" : bodyColor;
        ctx.beginPath();
        ctx.moveTo(9, -23.5);
        ctx.quadraticCurveTo(12, -29.5, 15, -28);
        ctx.quadraticCurveTo(16, -23, 16.5, -19.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = earInnerColor;
        ctx.beginPath();
        ctx.moveTo(10.5, -23.5);
        ctx.lineTo(13.5, -27);
        ctx.lineTo(15, -21.5);
        ctx.closePath();
        ctx.fill();

        // Face
        if (isSleeping) {
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = strokeColor;
          ctx.beginPath();
          ctx.arc(6, -16.5, 2.4, 0.15 * Math.PI, 0.85 * Math.PI, false);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(12, -16.5, 2.4, 0.15 * Math.PI, 0.85 * Math.PI, false);
          ctx.stroke();
        } else {
          ctx.fillStyle = eyeColor;
          ctx.beginPath();
          ctx.ellipse(6, -17, 2.2, 2.8, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.ellipse(12, -17, 2.2, 2.8, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.arc(5.2, -18, 0.9, 0, Math.PI * 2);
          ctx.arc(11.2, -18, 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = noseColor;
        ctx.beginPath();
        ctx.moveTo(8.2, -13.8);
        ctx.lineTo(10.2, -13.8);
        ctx.lineTo(9.2, -12.4);
        ctx.closePath();
        ctx.fill();

        ctx.lineWidth = 1.3;
        ctx.strokeStyle = variant === "black" ? "#8E9AA8" : strokeColor;
        ctx.beginPath();
        ctx.arc(8.2, -11.8, 1.3, 0.1 * Math.PI, 0.9 * Math.PI, false);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(10.4, -11.8, 1.3, 0.1 * Math.PI, 0.9 * Math.PI, false);
        ctx.stroke();

        ctx.fillStyle = "rgba(251, 113, 133, 0.4)";
        ctx.beginPath();
        ctx.arc(3.5, -14.5, 2.0, 0, Math.PI * 2);
        ctx.arc(14.5, -14.5, 2.0, 0, Math.PI * 2);
        ctx.fill();

        ctx.lineWidth = 1.0;
        ctx.strokeStyle = variant === "black" ? "#71788E" : "#B8A48B";
        ctx.beginPath();
        ctx.moveTo(1, -14.5);
        ctx.lineTo(-4, -16);
        ctx.moveTo(1, -12.5);
        ctx.lineTo(-4, -12.5);
        ctx.moveTo(16, -14.5);
        ctx.lineTo(21, -16);
        ctx.moveTo(16, -12.5);
        ctx.lineTo(21, -12.5);
        ctx.stroke();
        ctx.restore();
      }

      function drawGardenDog(ctx, a, now) {
        ctx.save();
        ctx.translate(a.x, a.y);
        const sc = a.scale || 1;
        ctx.scale(sc, sc);
        ctx.fillStyle = "rgba(10, 20, 12, 0.28)";
        ctx.beginPath();
        ctx.ellipse(0, 2, 18, 5.5, 0, 0, Math.PI * 2);
        ctx.fill();

        const isSleeping = a.state === "sleeping";
        const sleepBreath = isSleeping ? Math.sin(now * 0.003) * 0.7 : 0;
        const walkHop =
          a.state === "walking" ? Math.abs(Math.sin(a.hopPhase || 0)) * 3.8 : 0;
        ctx.translate(0, -walkHop + (isSleeping ? 1.6 + sleepBreath : 0));
        if (isSleeping) ctx.scale(1.04, 0.93);
        if (a.facingLeft) ctx.scale(-1, 1);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        const variant = a.variant || "golden";
        let bodyColor = "#E6933A",
          muzzleColor = "#FFFDF0",
          earColor = "#E6933A",
          earInnerColor = "#D97D29",
          strokeColor = "#3A2814";
        if (variant === "choco") {
          bodyColor = "#78350F";
          muzzleColor = "#FEF3C7";
          earColor = "#78350F";
          earInnerColor = "#5C2809";
          strokeColor = "#280F02";
        } else if (variant === "dalmatian") {
          bodyColor = "#FFFFFF";
          muzzleColor = "#FFFFFF";
          earColor = "#27272A";
          earInnerColor = "#3F3F46";
          strokeColor = "#18181B";
        } else if (variant === "starry") {
          bodyColor = "#FBBF24";
          muzzleColor = "#FEF08A";
          earColor = "#F59E0B";
          earInnerColor = "#D97706";
          strokeColor = "#78350F";
        }
        const outlineWidth = 2.0;

        // Tail
        const tailWag = Math.sin(a.tailPhase || 0) * 0.22;
        ctx.save();
        ctx.translate(-10, -9);
        ctx.rotate(tailWag);
        ctx.lineWidth = outlineWidth + 2.5;
        ctx.strokeStyle = bodyColor;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(-5, -5, -9, -15);
        ctx.stroke();
        ctx.lineWidth = outlineWidth;
        ctx.strokeStyle = strokeColor;
        ctx.stroke();
        ctx.restore();

        // Back Paw & Body
        ctx.fillStyle = bodyColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = outlineWidth;
        ctx.beginPath();
        ctx.ellipse(-7.5, -2, 6.5, 4.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(0, -9.5, 14, 11, -0.05, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        if (variant === "dalmatian") {
          ctx.fillStyle = "#27272A";
          ctx.beginPath();
          ctx.arc(-4, -13, 2.2, 0, Math.PI * 2);
          ctx.arc(3, -14, 1.8, 0, Math.PI * 2);
          ctx.arc(-2, -6, 2.0, 0, Math.PI * 2);
          ctx.arc(-8, -4, 1.6, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = muzzleColor;
          ctx.beginPath();
          ctx.ellipse(2, -7.5, 7.5, 7.5, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        // Front Paws
        const legSwing =
          a.state === "walking" ? Math.sin(a.hopPhase || 0) * 4 : 0;
        ctx.fillStyle = muzzleColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = outlineWidth;
        ctx.beginPath();
        ctx.ellipse(5 + legSwing, -1.2, 4, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(10.5 - legSwing, -1.2, 4, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Far Ear & Head
        ctx.fillStyle = earColor;
        ctx.beginPath();
        ctx.moveTo(1.5, -23.5);
        ctx.quadraticCurveTo(-3, -24, -4, -17);
        ctx.quadraticCurveTo(-4, -12, -1.5, -13);
        ctx.quadraticCurveTo(0.5, -14, 2, -18);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = bodyColor;
        ctx.beginPath();
        ctx.ellipse(8, -17.5, 10.5, 9.5, 0.05, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = muzzleColor;
        ctx.beginPath();
        ctx.ellipse(12.5, -14.5, 5.5, 4.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = "#8E6740";
        ctx.stroke();

        ctx.fillStyle = earColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = outlineWidth;
        ctx.beginPath();
        ctx.moveTo(4.5, -24.5);
        ctx.quadraticCurveTo(0.5, -22, -0.5, -15.5);
        ctx.quadraticCurveTo(-0.5, -10.5, 2.5, -11.5);
        ctx.quadraticCurveTo(5, -13.5, 5.5, -19);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = earInnerColor;
        ctx.beginPath();
        ctx.ellipse(2, -16, 1.6, 3.2, -0.2, 0, Math.PI * 2);
        ctx.fill();

        if (isSleeping) {
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = strokeColor;
          ctx.beginPath();
          ctx.arc(8, -17.5, 2.5, 0.15 * Math.PI, 0.85 * Math.PI, false);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(13.8, -17.5, 2.5, 0.15 * Math.PI, 0.85 * Math.PI, false);
          ctx.stroke();
        } else {
          ctx.fillStyle = "#232B2B";
          ctx.beginPath();
          ctx.ellipse(8, -17.5, 2.3, 2.8, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.ellipse(13.8, -17.5, 2.1, 2.6, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.arc(7.2, -18.3, 0.9, 0, Math.PI * 2);
          ctx.arc(13.2, -18.3, 0.8, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = "#232B2B";
        ctx.beginPath();
        ctx.ellipse(14.8, -14.8, 2.2, 1.7, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.7)";
        ctx.beginPath();
        ctx.arc(14.2, -15.3, 0.6, 0, Math.PI * 2);
        ctx.fill();

        if (a.state === "walking") {
          ctx.fillStyle = "#FB7185";
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.ellipse(13.5, -11.5, 2.0, 2.8, 0.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = strokeColor;
          ctx.beginPath();
          ctx.arc(13, -12.8, 2, 0.2 * Math.PI, 0.9 * Math.PI, false);
          ctx.stroke();
        }

        ctx.fillStyle = "rgba(251, 113, 133, 0.4)";
        ctx.beginPath();
        ctx.arc(6.8, -14.2, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      function drawGardenRabbit(ctx, a, now) {
        ctx.save();
        ctx.translate(a.x, a.y);
        const sc = a.scale || 1;
        ctx.scale(sc, sc);
        ctx.fillStyle = "rgba(10, 20, 12, 0.28)";
        ctx.beginPath();
        ctx.ellipse(0, 2, 15, 5, 0, 0, Math.PI * 2);
        ctx.fill();

        const isSleeping = a.state === "sleeping";
        const sleepBreath = isSleeping ? Math.sin(now * 0.003) * 0.7 : 0;
        const walkHop =
          a.state === "walking" ? Math.abs(Math.sin(a.hopPhase || 0)) * 7.5 : 0;
        ctx.translate(0, -walkHop + (isSleeping ? 1.6 + sleepBreath : 0));
        if (isSleeping) ctx.scale(1.04, 0.93);
        if (a.facingLeft) ctx.scale(-1, 1);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        const variant = a.variant || "white";
        let bodyColor = "#FFFFFF",
          shadowWhite = "#F3F4F6",
          earInnerColor = "#FCE7F3",
          strokeColor = "#374151";
        if (variant === "caramel") {
          bodyColor = "#C27838";
          shadowWhite = "#9A5018";
          earInnerColor = "#FDE2E4";
          strokeColor = "#3A1E06";
        } else if (variant === "grey") {
          bodyColor = "#9CA3AF";
          shadowWhite = "#6B7280";
          earInnerColor = "#FBCFE8";
          strokeColor = "#1F2937";
        } else if (variant === "sakura_rabbit") {
          bodyColor = "#FFF5F8";
          shadowWhite = "#FBCFE8";
          earInnerColor = "#F472B6";
          strokeColor = "#831843";
        }
        const outlineWidth = 2.0;

        // Tail & Hind Leg
        ctx.fillStyle = variant === "caramel" ? "#FFFFFF" : bodyColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = outlineWidth;
        ctx.beginPath();
        ctx.arc(-11, -8, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = shadowWhite;
        ctx.beginPath();
        ctx.ellipse(-5, -4, 7, 5, -0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = variant === "caramel" ? "#FFFFFF" : bodyColor;
        ctx.beginPath();
        ctx.ellipse(-2, -1, 5.5, 3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Body
        ctx.fillStyle = bodyColor;
        ctx.beginPath();
        ctx.ellipse(0, -9, 12.5, 10, -0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (variant === "caramel") {
          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.ellipse(3, -7.5, 6, 6, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        // Front Paws
        const legSwing =
          a.state === "walking" ? Math.sin(a.hopPhase || 0) * 5 : 0;
        ctx.fillStyle = variant === "caramel" ? "#FFFFFF" : bodyColor;
        ctx.beginPath();
        ctx.ellipse(6 + legSwing, -1.5, 3.5, 2.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(10 - legSwing, -1.5, 3.5, 2.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Ears
        const earHopDrag =
          a.state === "walking" ? Math.sin(a.hopPhase || 0) * -0.025 : 0;
        ctx.save();
        ctx.translate(4, -22);
        ctx.rotate(earHopDrag);
        ctx.fillStyle = bodyColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = outlineWidth;
        ctx.beginPath();
        ctx.ellipse(-3, -11, 4, 11, -0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = earInnerColor;
        ctx.beginPath();
        ctx.ellipse(-3, -11, 2.2, 8.5, -0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = bodyColor;
        ctx.beginPath();
        ctx.ellipse(4, -10, 4, 11, 0.14, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = earInnerColor;
        ctx.beginPath();
        ctx.ellipse(4, -10, 2.2, 8.5, 0.14, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Head & Face
        ctx.fillStyle = bodyColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = outlineWidth;
        ctx.beginPath();
        ctx.ellipse(8, -17.5, 10, 9, 0.05, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (variant === "caramel") {
          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.moveTo(8, -25);
          ctx.lineTo(6, -14);
          ctx.lineTo(12, -14);
          ctx.lineTo(9.5, -25);
          ctx.closePath();
          ctx.fill();
        }
        if (isSleeping) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = strokeColor;
          ctx.beginPath();
          ctx.arc(6, -16.5, 2.4, 0.15 * Math.PI, 0.85 * Math.PI, false);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(11.5, -16.5, 2.4, 0.15 * Math.PI, 0.85 * Math.PI, false);
          ctx.stroke();
        } else {
          ctx.fillStyle = "#232B2B";
          ctx.beginPath();
          ctx.ellipse(6, -17, 2.2, 2.8, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.ellipse(12, -17, 2.2, 2.8, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.arc(5.2, -18, 0.9, 0, Math.PI * 2);
          ctx.arc(11.2, -18, 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = "#F472B6";
        ctx.beginPath();
        ctx.ellipse(9, -13.5, 1.8, 1.3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = variant === "caramel" ? "#371C06" : strokeColor;
        ctx.beginPath();
        ctx.moveTo(9, -12.2);
        ctx.lineTo(9, -11.2);
        ctx.arc(7.6, -10.8, 1.4, 0.1 * Math.PI, 0.9 * Math.PI, false);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(10.4, -10.8, 1.4, 0.1 * Math.PI, 0.9 * Math.PI, false);
        ctx.stroke();
        ctx.fillStyle = "rgba(244, 114, 182, 0.45)";
        ctx.beginPath();
        ctx.arc(3.5, -14.5, 2.2, 0, Math.PI * 2);
        ctx.arc(14.5, -14.5, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      function drawGardenButterfly(ctx, a) {
        ctx.save();
        ctx.translate(a.x, a.y);
        const sc = a.scale || 1;
        ctx.scale(sc, sc);
        ctx.fillStyle = "rgba(10, 20, 12, 0.16)";
        ctx.beginPath();
        ctx.ellipse(0, 16, 7, 2.5, 0, 0, Math.PI * 2);
        ctx.fill();
        if (a.facingLeft) ctx.scale(-1, 1);

        const variant = a.variant || "violet";
        let wingTopColor = "#A855F7",
          wingBottomColor = "#EC4899",
          strokeColor = "#3B0764";
        if (variant === "blue") {
          wingTopColor = "#0284C7";
          wingBottomColor = "#38BDF8";
          strokeColor = "#082F49";
        } else if (variant === "golden") {
          wingTopColor = "#F59E0B";
          wingBottomColor = "#FBBF24";
          strokeColor = "#451A03";
        } else if (variant === "aurora") {
          wingTopColor = "#38BDF8";
          wingBottomColor = "#EC4899";
          strokeColor = "#0F172A";
        }
        const wingFlap = Math.cos(a.wingPhase || 0) * 0.95;

        function drawWingSide(flip) {
          ctx.save();
          ctx.scale(flip * Math.max(0.12, Math.abs(wingFlap)), 1);
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.fillStyle = wingTopColor;
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(0, -6);
          ctx.bezierCurveTo(-8, -20, -19, -15, -13, -3);
          ctx.bezierCurveTo(-10, 0, -2, -2, 0, -4);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = wingBottomColor;
          ctx.beginPath();
          ctx.moveTo(0, -2);
          ctx.bezierCurveTo(-8, 2, -15, 6, -10, 11);
          ctx.bezierCurveTo(-6, 12, -2, 4, 0, 0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.arc(-11, -10, 1.5, 0, Math.PI * 2);
          ctx.arc(-7, 7, 1.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        drawWingSide(-1);
        drawWingSide(1);

        ctx.fillStyle = strokeColor;
        ctx.beginPath();
        ctx.ellipse(0, 0, 2.0, 7.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(0, -8, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(-1, -10);
        ctx.quadraticCurveTo(-3, -15, -6, -14);
        ctx.moveTo(1, -10);
        ctx.quadraticCurveTo(3, -15, 6, -14);
        ctx.stroke();
        ctx.restore();
      }

      function getAnimalSideBounds(side) {
        const gap = Math.max(76, w * 0.14);
        if (side === "left") return [w * 0.06, Math.max(w * 0.14, cx - gap)];
        return [Math.min(w * 0.86, cx + gap), w * 0.94];
      }

      function initGardenAnimals(splitSides = false) {
        act6Animals = [];
        const animalSpecs = [
          { type: "cat", variant: "calico", speed: 28, scale: 1.42 },
          { type: "cat", variant: "black", speed: 26, scale: 1.38 },
          { type: "dog", variant: "golden", speed: 32, scale: 1.46 },
          { type: "rabbit", variant: "white", speed: 34, scale: 1.38 },
          { type: "rabbit", variant: "caramel", speed: 30, scale: 1.34 },
          { type: "butterfly", variant: "violet", speed: 40, scale: 1.22 },
          { type: "butterfly", variant: "aurora", speed: 36, scale: 1.18 },
          { type: "butterfly", variant: "golden", speed: 38, scale: 1.15 },
        ];
        const minDim = Math.min(w, h);
        const mobileMul =
          minDim < 450 ? 0.62 : minDim < 620 ? 0.72 : minDim < 820 ? 0.88 : 1;
        animalSpecs.forEach((sp, idx) => {
          const isFly = sp.type === "butterfly";
          const side = idx % 2 === 0 ? "left" : "right";
          const [minX, maxX] = splitSides
            ? getAnimalSideBounds(side)
            : [w * 0.08, w * 0.92];
          const ax = rand(minX, maxX);
          const minY = isFly ? act6HillY(ax) - 42 : act6HillY(ax) + 20;
          const maxY = isFly ? act6HillY(ax) + 46 : h - 22;
          const ay = rand(minY, Math.max(minY + 12, maxY));
          const tx = rand(minX, maxX);
          const tMinY = isFly ? act6HillY(tx) - 42 : act6HillY(tx) + 20;
          const tMaxY = isFly ? act6HillY(tx) + 46 : h - 22;
          act6Animals.push({
            type: sp.type,
            variant: sp.variant,
            side,
            x: ax,
            y: ay,
            tx,
            ty: rand(tMinY, Math.max(tMinY + 12, tMaxY)),
            speed: sp.speed,
            scale: sp.scale * mobileMul,
            facingLeft: tx < ax,
            state: "walking",
            pauseTimer: idx * 0.35,
            hopPhase: rand(0, Math.PI * 2),
            tailPhase: rand(0, Math.PI * 2),
            wingPhase: rand(0, Math.PI * 2),
          });
        });
      }

      function updateAndDrawGardenAnimals(dt, stageFade, splitSides = false) {
        const nowMs = totalTime * 1000;
        act6Animals.forEach((a, idx) => {
          const isFly = a.type === "butterfly";
          a.tailPhase += dt * 4.5;
          if (isFly) a.wingPhase += dt * 16;

          const side = a.side || (idx % 2 === 0 ? "left" : "right");
          const [minX, maxX] = splitSides
            ? getAnimalSideBounds(side)
            : [w * 0.08, w * 0.92];

          if (a.pauseTimer > 0) {
            a.pauseTimer -= dt;
            a.state = isFly ? "walking" : "idle";
            if (isFly) {
              a.y += Math.sin(totalTime * 4 + a.hopPhase) * 14 * dt;
            }
          } else {
            a.state = "walking";
            const dx = a.tx - a.x;
            const dy = a.ty - a.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 8) {
              a.pauseTimer = isFly ? rand(0.2, 0.7) : rand(1.1, 2.8);
              const nx = rand(minX, maxX);
              const minY = isFly ? act6HillY(nx) - 42 : act6HillY(nx) + 20;
              const maxY = isFly ? act6HillY(nx) + 46 : h - 22;
              a.tx = nx;
              a.ty = rand(minY, Math.max(minY + 12, maxY));
              a.facingLeft = a.tx < a.x;
            } else {
              const step = Math.min(dist, a.speed * dt);
              a.x += (dx / dist) * step;
              a.y += (dy / dist) * step;
              a.facingLeft = dx < 0;
              a.hopPhase += dt * (a.type === "rabbit" ? 11 : 9);
              if (isFly) {
                a.y += Math.sin(totalTime * 5 + a.hopPhase) * 18 * dt;
              }
            }
          }
          if (splitSides) {
            a.x = Math.max(minX, Math.min(maxX, a.x));
            a.tx = Math.max(minX, Math.min(maxX, a.tx));
          }
        });

        const sortedAnimals = [...act6Animals].sort((a, b) => {
          if (a.type === "butterfly" && b.type !== "butterfly") return 1;
          if (a.type !== "butterfly" && b.type === "butterfly") return -1;
          return a.y - b.y;
        });
        ctx.save();
        ctx.globalAlpha = stageFade;
        sortedAnimals.forEach((a) => {
          if (a.type === "cat") drawGardenCat(ctx, a, nowMs);
          else if (a.type === "dog") drawGardenDog(ctx, a, nowMs);
          else if (a.type === "rabbit") drawGardenRabbit(ctx, a, nowMs);
          else if (a.type === "butterfly") drawGardenButterfly(ctx, a);
        });
        ctx.restore();
      }

      function runAct6(dt) {
        const stageFade = getActFade(1.25, 1.35);
        const landX = cx - Math.min(115, w * 0.16);
        const landY = act6HillY(landX) + 12;
        const roseX = cx + Math.min(88, w * 0.14);
        const roseY = act6HillY(roseX) + 34;

        if (act6Cutscene > 0 && !isTransitioning) {
          act6Cutscene += dt;
        }
        const zoomT = act6Cutscene > 0 ? Math.min(1, act6Cutscene / 2.1) : 0;
        const zoomE =
          zoomT < 0.5 ? 2 * zoomT * zoomT : 1 - Math.pow(-2 * zoomT + 2, 2) / 2;
        const camZoom = lerp(1, 3.8, zoomE);

        ctx.save();
        if (camZoom > 1.001) {
          const focusY = roseY - 14;
          ctx.translate(lerp(roseX, cx, zoomE), lerp(focusY, h * 0.62, zoomE));
          ctx.scale(camZoom, camZoom);
          ctx.translate(-roseX, -focusY);
        }

        // Langit malam berbintang & bulan purnama lembut
        ctx.save();
        ctx.globalAlpha = stageFade;

        // Bintang berkelip di langit malam (di atas garis bukit)
        const starCount = 78;
        for (let i = 0; i < starCount; i++) {
          const sx = (((i * 7919 + 104729) % 10000) / 10000) * w;
          const sy = (((i * 6271 + 31337) % 10000) / 10000) * (h * 0.68);
          const sr = 0.65 + ((i * 17) % 10) * 0.14;
          const twinkle =
            0.42 +
            0.58 * Math.sin(totalTime * (1.1 + (i % 5) * 0.35) + i * 1.9);
          const tint =
            i % 7 === 0
              ? "254, 243, 199"
              : i % 4 === 0
                ? "219, 234, 254"
                : "248, 250, 252";

          ctx.fillStyle = `rgba(${tint}, ${(0.35 + (i % 4) * 0.14) * twinkle})`;
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.fill();

          // Kilau halus untuk bintang paling terang
          if (i % 11 === 0) {
            const glowR = sr * 4.2;
            const sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, glowR);
            sg.addColorStop(0, `rgba(${tint}, ${0.32 * twinkle})`);
            sg.addColorStop(1, "transparent");
            ctx.fillStyle = sg;
            ctx.beginPath();
            ctx.arc(sx, sy, glowR, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Bulan & pendar cahaya malam
        const moonX = Math.min(w - 72, cx + Math.max(w * 0.28, 220));
        const moonY = Math.max(88, h * 0.21);
        const moonR = Math.max(26, Math.min(w, h) * 0.052);

        const moonOuterHalo = ctx.createRadialGradient(
          moonX,
          moonY,
          moonR * 0.6,
          moonX,
          moonY,
          moonR * 5.2,
        );
        moonOuterHalo.addColorStop(0, "rgba(226, 232, 240, 0.24)");
        moonOuterHalo.addColorStop(0.28, "rgba(199, 210, 254, 0.12)");
        moonOuterHalo.addColorStop(0.62, "rgba(148, 163, 184, 0.04)");
        moonOuterHalo.addColorStop(1, "transparent");
        ctx.fillStyle = moonOuterHalo;
        ctx.beginPath();
        ctx.arc(moonX, moonY, moonR * 5.2, 0, Math.PI * 2);
        ctx.fill();

        const moonInnerGlow = ctx.createRadialGradient(
          moonX,
          moonY,
          moonR * 0.85,
          moonX,
          moonY,
          moonR * 1.9,
        );
        moonInnerGlow.addColorStop(0, "rgba(248, 250, 252, 0.34)");
        moonInnerGlow.addColorStop(1, "transparent");
        ctx.fillStyle = moonInnerGlow;
        ctx.beginPath();
        ctx.arc(moonX, moonY, moonR * 1.9, 0, Math.PI * 2);
        ctx.fill();

        // Cakram bulan dengan tekstur kawah lembut
        ctx.save();
        ctx.beginPath();
        ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
        ctx.clip();

        const moonDisc = ctx.createRadialGradient(
          moonX - moonR * 0.28,
          moonY - moonR * 0.28,
          moonR * 0.1,
          moonX + moonR * 0.15,
          moonY + moonR * 0.15,
          moonR * 1.25,
        );
        moonDisc.addColorStop(0, "rgba(255, 253, 242, 0.98)");
        moonDisc.addColorStop(0.55, "rgba(241, 245, 249, 0.94)");
        moonDisc.addColorStop(1, "rgba(186, 198, 216, 0.88)");
        ctx.fillStyle = moonDisc;
        ctx.fillRect(moonX - moonR, moonY - moonR, moonR * 2, moonR * 2);

        const craters = [
          { ox: -0.28, oy: -0.18, r: 0.22, a: 0.16 },
          { ox: 0.22, oy: -0.25, r: 0.15, a: 0.14 },
          { ox: 0.14, oy: 0.24, r: 0.26, a: 0.18 },
          { ox: -0.18, oy: 0.32, r: 0.14, a: 0.12 },
          { ox: 0.36, oy: 0.05, r: 0.11, a: 0.13 },
        ];
        craters.forEach((cr) => {
          ctx.fillStyle = `rgba(148, 163, 184, ${cr.a})`;
          ctx.beginPath();
          ctx.arc(
            moonX + cr.ox * moonR,
            moonY + cr.oy * moonR,
            cr.r * moonR,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        });
        ctx.restore();

        ctx.restore();

        // Gambar siluet tanah gelap pekat + embun malam
        const traceGroundPath = () => {
          ctx.beginPath();
          ctx.moveTo(0, h);
          ctx.lineTo(0, act6HillY(0));
          const segs = 24;
          for (let i = 1; i <= segs; i++) {
            const gx = (i / segs) * w;
            ctx.lineTo(gx, act6HillY(gx));
          }
          ctx.lineTo(w, h);
          ctx.closePath();
        };

        ctx.save();
        ctx.globalAlpha = stageFade;
        traceGroundPath();
        ctx.clip();

        const soilGrad = ctx.createLinearGradient(0, h * 0.66, 0, h);
        soilGrad.addColorStop(0, "#0b1120");
        soilGrad.addColorStop(0.35, "#060913");
        soilGrad.addColorStop(1, "#02040a");
        ctx.fillStyle = soilGrad;
        ctx.fillRect(0, h * 0.6, w, h * 0.45);

        // Lapisan embun tipis yang akan tersingkap
        ctx.fillStyle = "rgba(148, 163, 184, 0.06)";
        ctx.fillRect(0, h * 0.65, w, h * 0.35);

        if (
          input.isDown &&
          !isTransitioning &&
          input.y >= act6HillY(input.x) - 32
        ) {
          const brushY = Math.max(act6HillY(input.x) + 6, input.y);
          const sx = act6BrushPrev ? act6BrushPrev.x : input.x;
          const sy = act6BrushPrev ? act6BrushPrev.y : brushY;
          act6BrushPrev = stampBrushStroke(
            maskCtx,
            act6BrushPrev,
            input.x,
            brushY,
            24,
            0.82,
          );
          act6Cells.forEach((cell) => {
            if (
              !cell.hit &&
              distPointToSegment(cell.x, cell.y, sx, sy, input.x, brushY) <= 28
            ) {
              cell.hit = true;
            }
          });
          grassNodes.forEach((g) => {
            if (
              !g.grown &&
              distPointToSegment(g.x, g.y, sx, sy, input.x, brushY) <= 28
            ) {
              g.grown = true;
            }
          });
          input.distTraveled = 0;
        } else {
          act6BrushPrev = null;
          input.distTraveled = 0;
        }

        // Tanah hijau bercahaya yang tersingkap oleh usapan
        colorCtx.clearRect(0, 0, w, h);
        const meadowGrad = colorCtx.createLinearGradient(0, h * 0.66, 0, h);
        meadowGrad.addColorStop(0, "rgba(74, 222, 128, 0.34)");
        meadowGrad.addColorStop(0.45, "rgba(22, 163, 74, 0.28)");
        meadowGrad.addColorStop(1, "rgba(15, 81, 50, 0.32)");
        colorCtx.fillStyle = meadowGrad;
        colorCtx.fillRect(0, 0, w, h);
        colorCtx.globalCompositeOperation = "destination-in";
        colorCtx.drawImage(maskCanvas, 0, 0);
        colorCtx.globalCompositeOperation = "source-over";
        ctx.drawImage(colorCanvas, 0, 0);

        // Gambar rumput & bunga liar berwarna di atas tanah
        grassNodes.forEach((g) => {
          if (!g.grown) return;
          g.s = lerp(g.s, 1, dt * 2.8);
          const sway = Math.sin(totalTime * 1.7 + g.phase) * 2.8 * g.s;
          const bloom = Math.max(0, Math.min(1, (g.s - 0.32) / 0.68));

          if (g.kind === "grass") {
            ctx.strokeStyle = g.greenCol;
            ctx.globalAlpha = 0.72 * g.s * stageFade;
            ctx.lineWidth = 1.5;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(g.x, g.y);
            ctx.quadraticCurveTo(
              g.x - 6 * g.s,
              g.y - g.h * 0.5 * g.s,
              g.x - 9 * g.s + sway * 0.7,
              g.y - g.h * 0.85 * g.s,
            );
            ctx.moveTo(g.x, g.y);
            ctx.quadraticCurveTo(
              g.x + 2 * g.flip * g.s,
              g.y - g.h * 0.55 * g.s,
              g.x + 4 * g.flip * g.s + sway,
              g.y - g.h * g.s,
            );
            ctx.moveTo(g.x, g.y);
            ctx.quadraticCurveTo(
              g.x + 7 * g.s,
              g.y - g.h * 0.45 * g.s,
              g.x + 10 * g.s + sway * 0.7,
              g.y - g.h * 0.75 * g.s,
            );
            ctx.stroke();
            ctx.globalAlpha = stageFade;
            return;
          }

          // Mekarkan bunga dengan visual Fella's Garden
          ctx.save();
          ctx.globalAlpha = Math.min(1, g.s * 1.15) * stageFade;
          ctx.translate(g.x, g.y);
          ctx.rotate(sway * 0.015);
          const fSc = g.s * (g.flowerScale || 0.8);
          ctx.scale(fSc, fSc);
          drawGardenFlower(ctx, 0, -38, {
            petalColor: g.petalCol,
            centerColor: g.centerCol,
            innerDotColor: g.innerDotCol,
            stemColor: g.stemCol,
            type: g.kind,
            scale: 1,
            hasSecondLeaf: g.hasSecondLeaf,
          });
          ctx.restore();
        });
        ctx.restore();

        // Garis cakrawala tanah halus
        ctx.save();
        ctx.strokeStyle = `rgba(134, 239, 172, ${0.16 * stageFade})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(0, act6HillY(0));
        for (let i = 1; i <= 24; i++) {
          const gx = (i / 24) * w;
          ctx.lineTo(gx, act6HillY(gx));
        }
        ctx.stroke();
        ctx.restore();

        // Efek pesawat POV samping terbang masuk dari kiri ke bawah lalu mendarat di bukit agak kiri
        const sc6 = getResponsiveScale();
        airplane.a = Math.min(1, airplane.a + dt * 1.8);
        if (!act6Landed) {
          const dx = landX - airplane.x;
          const dy = landY - airplane.y;
          const dist = Math.hypot(dx, dy);
          const glideSpd = Math.max(85, Math.min(260, dist * 2.1));
          if (dist > 4.5) {
            airplane.x += (dx / dist) * glideSpd * dt;
            airplane.y += (dy / dist) * glideSpd * dt;
            airplane.ang = lerp(
              airplane.ang,
              Math.atan2(dy, dx) * 0.65,
              dt * 5,
            );
            airplane.scale = lerp(airplane.scale, 1.28 * sc6, dt * 2.0);
          } else {
            act6Landed = true;
            SFX.land();
            airplane.x = landX;
            airplane.y = landY;
            airplane.ang = -0.05;
            shockwaves.push({
              x: landX,
              y: landY + 6 * sc6,
              r: 8 * sc6,
              a: 0.75,
            });
            for (let k = 0; k < 22; k++) {
              const ang = rand(-Math.PI, 0);
              const spd = rand(24, 75) * sc6;
              goldenMotes.push({
                x: landX + rand(-18, 18) * sc6,
                y: landY + 5 * sc6,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd * 0.55 - 10 * sc6,
                a: 0.9,
                s: rand(1.2, 2.5) * Math.max(0.74, sc6),
              });
            }
          }
        } else {
          airplane.x = landX;
          airplane.y = landY;
          airplane.ang = lerp(airplane.ang, -0.05, dt * 6);
          airplane.scale = lerp(airplane.scale, 1.28 * sc6, dt * 4);
        }

        // Bayangan pesawat di tanah saat mendekat & mendarat
        const groundDist = Math.max(0, landY - airplane.y);
        const shadowAlpha =
          Math.max(0, 0.42 - groundDist / 240) * airplane.a * stageFade;
        if (shadowAlpha > 0.01) {
          ctx.save();
          ctx.fillStyle = `rgba(2, 6, 23, ${shadowAlpha})`;
          ctx.beginPath();
          ctx.ellipse(
            airplane.x,
            landY + 7 * sc6,
            16 * airplane.scale,
            4.2 * airplane.scale,
            0,
            0,
            Math.PI * 2,
          );
          ctx.fill();
          ctx.restore();
        }

        // Gelombang debu sentuhan darat
        for (let i = shockwaves.length - 1; i >= 0; i--) {
          const sw = shockwaves[i];
          sw.r += 110 * dt;
          sw.a -= dt * 0.9;
          if (sw.a <= 0) shockwaves.splice(i, 1);
          else {
            ctx.strokeStyle = `rgba(253, 230, 138, ${sw.a})`;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.ellipse(sw.x, sw.y, sw.r, sw.r * 0.25, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        for (let i = goldenMotes.length - 1; i >= 0; i--) {
          const g = goldenMotes[i];
          g.x += g.vx * dt;
          g.y += g.vy * dt;
          g.vy += 35 * dt;
          g.a -= dt * 0.95;
          if (g.a <= 0) goldenMotes.splice(i, 1);
          else {
            ctx.fillStyle = `rgba(254, 243, 199, ${g.a})`;
            ctx.beginPath();
            ctx.arc(g.x, g.y, g.s, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        drawSideAirplane(
          ctx,
          airplane.x,
          airplane.y,
          airplane.ang,
          airplane.scale,
          airplane.a * stageFade,
        );

        // Hewan-hewan Fella's Garden yang berjalan & beterbangan di sekitar tanah (tetap aktif meski tanah belum digambar)
        updateAndDrawGardenAnimals(dt, stageFade, false);

        // Satu kuncup mawar yang belum mekar (bunga yang sama di Babak 7)
        const hitCells = act6Cells.filter((c) => c.hit).length;
        const act6Target = Math.max(1, Math.ceil(act6Cells.length * 0.94));
        const act6Prog = Math.min(1, hitCells / act6Target);
        if (act6Prog >= 1 && maskCtx) {
          maskCtx.save();
          maskCtx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, dt * 2.8)})`;
          maskCtx.fillRect(0, 0, w, h);
          maskCtx.restore();
        }

        ctx.save();
        const budGlow = (0.2 + act6Prog * 0.45 + zoomE * 0.35) * stageFade;
        const bgRose = ctx.createRadialGradient(
          roseX,
          roseY - 10,
          2,
          roseX,
          roseY - 10,
          28 + zoomE * 18,
        );
        bgRose.addColorStop(0, `rgba(249, 168, 212, ${0.42 * budGlow})`);
        bgRose.addColorStop(0.55, `rgba(254, 240, 138, ${0.22 * budGlow})`);
        bgRose.addColorStop(1, "transparent");
        ctx.fillStyle = bgRose;
        ctx.beginPath();
        ctx.arc(roseX, roseY - 10, 28 + zoomE * 18, 0, Math.PI * 2);
        ctx.fill();

        const budMinDim = Math.min(w, h);
        const budScale =
          0.25 * (budMinDim < 450 ? 0.7 : budMinDim < 620 ? 0.8 : 1);
        drawSingleRose(
          ctx,
          roseX,
          roseY,
          budScale,
          0,
          stageFade * (0.45 + act6Prog * 0.55),
        );
        ctx.restore();

        // Glow kuas lembut saat menggosok tanah
        if (input.isDown && !isTransitioning && act6Cutscene === 0) {
          const by = Math.max(act6HillY(input.x), input.y);
          const bg = ctx.createRadialGradient(input.x, by, 2, input.x, by, 22);
          bg.addColorStop(0, "rgba(134, 239, 172, 0.25)");
          bg.addColorStop(1, "transparent");
          ctx.fillStyle = bg;
          ctx.beginPath();
          ctx.arc(input.x, by, 22, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore(); // Tutup transformasi zoom-in kamera

        if (act6Cutscene > 0) {
          uiStatus.classList.remove("visible");
        } else {
          setStatus(`KEHIDUPAN DITANAM: ${Math.floor(act6Prog * 100)}%`);
        }
        if (
          act6Prog >= 1 &&
          actTextFinished &&
          actTime > 8 &&
          act6Cutscene === 0 &&
          !isTransitioning
        ) {
          act6Cutscene = 0.01;
        }
        if (act6Cutscene >= 2.1 && !isTransitioning) {
          advanceAct(900);
        }
      }

      function runAct7(dt) {
        const stageFade = getActFade(1.25, 1.35);
        const roseSc = Math.min(w * 0.72, h * 0.44, 340) / 310;
        const bx = cx,
          by = h * 0.62 + Math.sin(totalTime * 1.5) * 5;
        const roseCoreX = bx;
        const roseCoreY = by - 35 * roseSc;
        const shieldR = Math.max(34, Math.min(w, h) * 0.055);

        // Latar fajar puitis: kabut lembut & bokeh partikel cahaya melayang
        ctx.save();
        ctx.globalAlpha = stageFade;
        const dawnMist = ctx.createLinearGradient(0, h * 0.52, 0, h);
        dawnMist.addColorStop(0, "transparent");
        dawnMist.addColorStop(0.55, "rgba(244, 114, 182, 0.08)");
        dawnMist.addColorStop(1, "rgba(253, 224, 71, 0.12)");
        ctx.fillStyle = dawnMist;
        ctx.fillRect(0, h * 0.52, w, h * 0.48);

        for (let i = 0; i < 20; i++) {
          const px =
            (((i * 5381 + 19391 + totalTime * (4 + (i % 4) * 2.5)) % 10000) /
              10000) *
            w;
          const py =
            h -
            (((i * 3571 + totalTime * (10 + (i % 5) * 4)) % 10000) / 10000) *
              (h * 0.85);
          const pr = 2.2 + (i % 5) * 1.8;
          const pulse = 0.35 + 0.65 * Math.sin(totalTime * 1.3 + i * 1.7);
          const rgb = i % 2 === 0 ? "254, 240, 138" : "244, 114, 182";
          ctx.fillStyle = `rgba(${rgb}, ${0.06 * pulse})`;
          ctx.beginPath();
          ctx.arc(px, py, pr * 3.0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = `rgba(${rgb}, ${0.18 * pulse})`;
          ctx.beginPath();
          ctx.arc(px, py, pr * 1.15, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // Update posisi perisai cahaya mengikuti kursor/sentuhan
        act7ShieldX = lerp(act7ShieldX || cx, input.x || cx, dt * 20);
        act7ShieldY = lerp(
          act7ShieldY || h * 0.44,
          input.y || h * 0.44,
          dt * 20,
        );
        act7Shake = Math.max(0, act7Shake - dt * 1.6);

        // Spawn embusan abu-abu (ekspektasi) & embun cahaya (jati diri)
        if (!isTransitioning && act7Prog < 1) {
          act7SpawnTimer -= dt;
          if (act7SpawnTimer <= 0) {
            act7SpawnTimer = rand(0.58, 0.92);
            const side = Math.floor(rand(0, 3)); // 0: kiri, 1: kanan, 2: atas
            let sx, sy;
            if (side === 0) {
              sx = -24;
              sy = rand(h * 0.2, h * 0.78);
            } else if (side === 1) {
              sx = w + 24;
              sy = rand(h * 0.2, h * 0.78);
            } else {
              sx = rand(w * 0.15, w * 0.85);
              sy = -24;
            }
            const isShadow = Math.random() < (act7Prog < 0.22 ? 0.38 : 0.52);
            const spd = isShadow ? rand(82, 128) : rand(72, 112);
            act7Orbs.push({
              x: sx,
              y: sy,
              kind: isShadow ? "shadow" : "light",
              spd,
              r: isShadow ? rand(13, 17) : rand(10, 13),
              phase: rand(0, Math.PI * 2),
              boosted: false,
            });
          }
        }

        // Update & cek tumbukan embusan abu-abu / embun cahaya
        for (let i = act7Orbs.length - 1; i >= 0; i--) {
          const o = act7Orbs[i];
          if (isTransitioning || act7Prog >= 1) {
            // Saat mekar penuh, sisa bayangan abu-abu sirna
            if (o.kind === "shadow") {
              act7Orbs.splice(i, 1);
              continue;
            }
          }
          const dx = roseCoreX - o.x;
          const dy = roseCoreY - o.y;
          const distToRose = Math.hypot(dx, dy) || 1;
          const curSpd = o.boosted ? o.spd * 2.0 : o.spd;
          const sway = Math.sin(totalTime * 3.5 + o.phase) * 22;
          o.x += ((dx / distToRose) * curSpd + (-dy / distToRose) * sway) * dt;
          o.y += ((dy / distToRose) * curSpd + (dx / distToRose) * sway) * dt;

          // Interaksi dengan perisai cahaya pemain
          const distToShield = Math.hypot(o.x - act7ShieldX, o.y - act7ShieldY);
          if (!isTransitioning && distToShield <= shieldR + o.r) {
            if (o.kind === "shadow") {
              SFX.playTone(587.33, { type: "sine", gain: 0.038, decay: 0.2 });
              shockwaves.push({ x: o.x, y: o.y, r: 6, a: 0.45 });
              for (let k = 0; k < 10; k++) {
                const ang = rand(0, Math.PI * 2);
                const sp = rand(25, 65);
                stardust.push({
                  x: o.x,
                  y: o.y,
                  vx: Math.cos(ang) * sp,
                  vy: Math.sin(ang) * sp,
                  a: 0.75,
                  s: rand(1.1, 2.0),
                  silver: true,
                });
              }
              act7Orbs.splice(i, 1);
              continue;
            } else if (!o.boosted) {
              o.boosted = true;
              SFX.playTone(783.99, { type: "sine", gain: 0.035, decay: 0.18 });
            }
          }

          // Sampai ke bunga mawar
          if (distToRose <= 34 * roseSc) {
            if (o.kind === "light") {
              act7Prog = Math.min(1, act7Prog + 0.11);
              SFX.orbCatch(Math.round(act7Prog * 10));
              for (let k = 0; k < 14; k++) {
                const ang = rand(0, Math.PI * 2);
                const sp = rand(24, 70);
                stardust.push({
                  x: roseCoreX,
                  y: roseCoreY,
                  vx: Math.cos(ang) * sp,
                  vy: Math.sin(ang) * sp - 10,
                  a: 0.9,
                  s: rand(1.2, 2.5),
                  pink: k % 2 === 0,
                });
              }
            } else {
              act7Prog = Math.max(0, act7Prog - 0.06);
              act7Shake = 0.4;
              SFX.playNoise(0.12, {
                filterType: "lowpass",
                freq: 360,
                gain: 0.06,
                attack: 0.01,
              });
              for (let k = 0; k < 10; k++) {
                const ang = rand(0, Math.PI * 2);
                const sp = rand(20, 55);
                stardust.push({
                  x: roseCoreX,
                  y: roseCoreY,
                  vx: Math.cos(ang) * sp,
                  vy: Math.sin(ang) * sp,
                  a: 0.65,
                  s: rand(1.2, 2.2),
                  silver: true,
                });
              }
            }
            act7Orbs.splice(i, 1);
          }
        }

        if (act7Prog >= 1 && !act7BloomSounded) {
          act7BloomSounded = true;
          SFX.roseBloomDone();
          shockwaves.push({
            x: roseCoreX,
            y: roseCoreY,
            r: 18 * roseSc,
            a: 0.85,
          });
          for (let k = 0; k < 28; k++) {
            const ang = (k / 28) * Math.PI * 2 + rand(-0.1, 0.1);
            const spd = rand(38, 105);
            stardust.push({
              x: roseCoreX + Math.cos(ang) * 16,
              y: roseCoreY + Math.sin(ang) * 16,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd - 12,
              a: 1,
              s: rand(1.5, 3.0),
              pink: k % 2 === 0,
            });
          }
        }

        // Aura bunga mekar
        if (act7Prog > 0.04) {
          const glowR = (165 + act7Prog * 55) * roseSc;
          const fg = ctx.createRadialGradient(
            roseCoreX,
            roseCoreY,
            8,
            roseCoreX,
            roseCoreY,
            glowR,
          );
          fg.addColorStop(
            0,
            `rgba(254, 240, 138, ${0.38 * act7Prog * stageFade})`,
          );
          fg.addColorStop(
            0.55,
            `rgba(244, 114, 182, ${0.22 * act7Prog * stageFade})`,
          );
          fg.addColorStop(1, "transparent");
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.arc(roseCoreX, roseCoreY, glowR, 0, Math.PI * 2);
          ctx.fill();
        }

        // Gambar bunga mawar (makin berwarna & mekar seiring act7Prog)
        const shakeX =
          act7Shake > 0 ? Math.sin(totalTime * 55) * 6 * act7Shake : 0;
        drawSingleRose(ctx, bx + shakeX, by, roseSc, act7Prog, stageFade);

        // Gambar embusan abu-abu & embun cahaya
        ctx.save();
        ctx.globalAlpha = stageFade;
        act7Orbs.forEach((o) => {
          if (o.kind === "shadow") {
            const sg = ctx.createRadialGradient(
              o.x,
              o.y,
              1,
              o.x,
              o.y,
              o.r * 1.45,
            );
            sg.addColorStop(0, "rgba(71, 85, 105, 0.92)");
            sg.addColorStop(0.55, "rgba(100, 116, 139, 0.55)");
            sg.addColorStop(1, "transparent");
            ctx.fillStyle = sg;
            ctx.beginPath();
            ctx.arc(o.x, o.y, o.r * 1.45, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = "rgba(148, 163, 184, 0.55)";
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.arc(o.x, o.y, o.r * 0.72, 0, Math.PI * 2);
            ctx.stroke();
          } else {
            const lg = ctx.createRadialGradient(
              o.x,
              o.y,
              1,
              o.x,
              o.y,
              o.r * 1.9,
            );
            lg.addColorStop(0, "rgba(255, 251, 235, 0.98)");
            lg.addColorStop(
              0.42,
              o.boosted
                ? "rgba(253, 224, 71, 0.78)"
                : "rgba(249, 168, 212, 0.65)",
            );
            lg.addColorStop(1, "transparent");
            ctx.fillStyle = lg;
            ctx.beginPath();
            ctx.arc(o.x, o.y, o.r * 1.9, 0, Math.PI * 2);
            ctx.fill();
          }
        });
        ctx.restore();

        // Kelopak cahaya berputar lembut saat bunga hampir mekar penuh
        if (act7Prog > 0.65) {
          const orbitAlpha = Math.min(1, (act7Prog - 0.65) / 0.35) * stageFade;
          ctx.save();
          for (let k = 0; k < 6; k++) {
            const ang = totalTime * 0.9 + (k / 6) * Math.PI * 2;
            const ox =
              roseCoreX +
              Math.cos(ang) * (82 + Math.sin(totalTime + k) * 10) * roseSc;
            const oy = roseCoreY + Math.sin(ang) * 48 * roseSc;
            ctx.fillStyle =
              k % 2 === 0
                ? `rgba(254, 240, 138, ${0.55 * orbitAlpha})`
                : `rgba(249, 168, 212, ${0.5 * orbitAlpha})`;
            ctx.beginPath();
            ctx.arc(ox, oy, 2.4, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        // Gelombang cahaya tangkisan & puncak mekar
        for (let i = shockwaves.length - 1; i >= 0; i--) {
          const sw = shockwaves[i];
          sw.r += 155 * dt;
          sw.a -= dt * 0.95;
          if (sw.a <= 0) shockwaves.splice(i, 1);
          else {
            ctx.strokeStyle = `rgba(254, 240, 138, ${sw.a * stageFade})`;
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        for (let i = stardust.length - 1; i >= 0; i--) {
          let s = stardust[i];
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          s.a -= dt * 1.25;
          if (s.a <= 0) stardust.splice(i, 1);
          else {
            ctx.fillStyle = s.silver
              ? `rgba(203, 213, 225, ${s.a})`
              : s.pink
                ? `rgba(249, 168, 212, ${s.a})`
                : `rgba(254, 240, 138, ${s.a})`;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.s, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Visual perisai cahaya pemain
        if (!isTransitioning) {
          ctx.save();
          ctx.globalAlpha = stageFade;
          const sg = ctx.createRadialGradient(
            act7ShieldX,
            act7ShieldY,
            4,
            act7ShieldX,
            act7ShieldY,
            shieldR,
          );
          sg.addColorStop(0, "rgba(255, 251, 235, 0.35)");
          sg.addColorStop(0.65, "rgba(254, 240, 138, 0.14)");
          sg.addColorStop(1, "transparent");
          ctx.fillStyle = sg;
          ctx.beginPath();
          ctx.arc(act7ShieldX, act7ShieldY, shieldR, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = "rgba(254, 240, 138, 0.55)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(act7ShieldX, act7ShieldY, shieldR * 0.85, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        setStatus(`MEKAR: ${Math.floor(act7Prog * 100)}%`);
        if (act7Prog >= 1 && actTextFinished && actTime > 8) advanceAct(900);
      }

      function runAct8(dt) {
        const stageFade = getActFade(1.25, 1.35);
        const completionGlow = Math.min(1, act8Count / 7);
        if (!isTransitioning) act8Intro += dt;

        const roseX = cx + Math.min(88, w * 0.14);
        const roseY = act6HillY(roseX) + 34;

        // 1. Selesaikan zoom-out halus dari bunga mawar Babak 7 terlebih dahulu (0.0s - 2.0s)
        const zoomT = Math.min(1, act8Intro / 2.0);
        const zoomE =
          zoomT < 0.5 ? 2 * zoomT * zoomT : 1 - Math.pow(-2 * zoomT + 2, 2) / 2;
        const camZoom = lerp(3.4, 1.0, zoomE);

        ctx.save();
        if (camZoom > 1.001) {
          const focusY = roseY - 14;
          const camX = lerp(roseX, cx, zoomE);
          const camY = lerp(focusY, h * 0.5, zoomE);
          ctx.translate(cx, h * 0.5);
          ctx.scale(camZoom, camZoom);
          ctx.translate(-camX, -camY);
        }

        // Hitung fase cutscene penutup lebih awal agar sunrise & angin bisa memengaruhi langit & bukit
        const mornT =
          act8Cutscene > 0
            ? Math.max(0, Math.min(1, (act8Cutscene - 26.9) / 4.2))
            : 0;
        const mornE = mornT * mornT * (3 - 2 * mornT);
        const windT =
          act8Cutscene > 0
            ? Math.max(0, Math.min(1, (act8Cutscene - 34.6) / 1.4))
            : 0;

        // Langit malam berbintang & bulan yang sama dengan Babak 6
        ctx.save();
        ctx.globalAlpha = stageFade;
        for (let i = 0; i < 78; i++) {
          const sx = (((i * 7919 + 104729) % 10000) / 10000) * w;
          const sy = (((i * 6271 + 31337) % 10000) / 10000) * (h * 0.68);
          const sr = 0.65 + ((i * 17) % 10) * 0.14;
          const twinkle =
            0.42 +
            0.58 * Math.sin(totalTime * (1.1 + (i % 5) * 0.35) + i * 1.9);
          const tint =
            i % 7 === 0
              ? "254, 243, 199"
              : i % 4 === 0
                ? "219, 234, 254"
                : "248, 250, 252";
          ctx.fillStyle = `rgba(${tint}, ${(0.35 + (i % 4) * 0.14) * twinkle})`;
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.fill();
        }

        // Bulan purnama yang sama dengan Babak 6
        const moonX = Math.min(w - 72, cx + Math.max(w * 0.28, 220));
        const moonY = Math.max(88, h * 0.21);
        const moonR = Math.max(26, Math.min(w, h) * 0.052);
        const moonOuterHalo = ctx.createRadialGradient(
          moonX,
          moonY,
          moonR * 0.6,
          moonX,
          moonY,
          moonR * 5.2,
        );
        moonOuterHalo.addColorStop(0, "rgba(226, 232, 240, 0.24)");
        moonOuterHalo.addColorStop(0.28, "rgba(199, 210, 254, 0.12)");
        moonOuterHalo.addColorStop(0.62, "rgba(148, 163, 184, 0.04)");
        moonOuterHalo.addColorStop(1, "transparent");
        ctx.fillStyle = moonOuterHalo;
        ctx.beginPath();
        ctx.arc(moonX, moonY, moonR * 5.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.beginPath();
        ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
        ctx.clip();
        const moonDisc = ctx.createRadialGradient(
          moonX - moonR * 0.28,
          moonY - moonR * 0.28,
          moonR * 0.1,
          moonX + moonR * 0.15,
          moonY + moonR * 0.15,
          moonR * 1.25,
        );
        moonDisc.addColorStop(0, "rgba(255, 253, 242, 0.98)");
        moonDisc.addColorStop(0.55, "rgba(241, 245, 249, 0.94)");
        moonDisc.addColorStop(1, "rgba(186, 198, 216, 0.88)");
        ctx.fillStyle = moonDisc;
        ctx.fillRect(moonX - moonR, moonY - moonR, moonR * 2, moonR * 2);
        ctx.restore();

        // Pendar hangat keemasan di langit atas saat lentera mulai dinyalakan
        if (completionGlow > 0) {
          const skyWarm = ctx.createRadialGradient(
            cx,
            h * 0.34,
            20,
            cx,
            h * 0.34,
            Math.max(w, h) * 0.65,
          );
          skyWarm.addColorStop(
            0,
            `rgba(253, 224, 71, ${0.15 * completionGlow})`,
          );
          skyWarm.addColorStop(
            0.5,
            `rgba(251, 146, 60, ${0.07 * completionGlow})`,
          );
          skyWarm.addColorStop(1, "transparent");
          ctx.fillStyle = skyWarm;
          ctx.fillRect(0, 0, w, h);
        }

        // Langit pagi & matahari terbit lembut di belakang bukit (tidak silau)
        if (mornE > 0) {
          const mornG = ctx.createLinearGradient(0, 0, 0, h * 0.78);
          mornG.addColorStop(0, `rgba(30, 96, 178, ${mornE * 0.68})`);
          mornG.addColorStop(0.58, `rgba(96, 165, 250, ${mornE * 0.48})`);
          mornG.addColorStop(1, `rgba(253, 186, 116, ${mornE * 0.42})`);
          ctx.fillStyle = mornG;
          ctx.fillRect(-400, -200, w + 800, h + 400);

          const sunX = cx + Math.min(115, w * 0.16);
          const sunY = lerp(act6HillY(sunX) + 28, act6HillY(sunX) - 22, mornE);
          const sunHalo = ctx.createRadialGradient(
            sunX,
            sunY,
            6,
            sunX,
            sunY,
            Math.max(w, h) * 0.28,
          );
          sunHalo.addColorStop(0, `rgba(255, 251, 235, ${mornE * 0.46})`);
          sunHalo.addColorStop(0.28, `rgba(253, 224, 71, ${mornE * 0.22})`);
          sunHalo.addColorStop(0.62, `rgba(251, 146, 60, ${mornE * 0.12})`);
          sunHalo.addColorStop(1, "transparent");
          ctx.fillStyle = sunHalo;
          ctx.beginPath();
          ctx.arc(sunX, sunY, Math.max(w, h) * 0.28, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = `rgba(255, 251, 235, ${mornE * 0.85})`;
          ctx.beginPath();
          ctx.arc(sunX, sunY, 16, 0, Math.PI * 2);
          ctx.fill();
        }

        // Bukit & padang rumput hijau berbunga dari Babak 6 (diperpanjang ke bawah agar selalu menempel saat zoom-out)
        ctx.beginPath();
        ctx.moveTo(-400, h + 600);
        ctx.lineTo(-400, act6HillY(0));
        ctx.lineTo(0, act6HillY(0));
        for (let i = 1; i <= 24; i++) {
          const gx = (i / 24) * w;
          ctx.lineTo(gx, act6HillY(gx));
        }
        ctx.lineTo(w + 400, act6HillY(w));
        ctx.lineTo(w + 400, h + 600);
        ctx.closePath();
        ctx.save();
        ctx.clip();

        const soilGrad = ctx.createLinearGradient(0, h * 0.66, 0, h);
        soilGrad.addColorStop(0, "#102820");
        soilGrad.addColorStop(0.4, "#0a1c17");
        soilGrad.addColorStop(1, "#040a0c");
        ctx.fillStyle = soilGrad;
        ctx.fillRect(-400, h * 0.55, w + 800, h * 0.65 + 600);

        const meadowGrad = ctx.createLinearGradient(0, h * 0.66, 0, h);
        meadowGrad.addColorStop(0, "rgba(74, 222, 128, 0.28)");
        meadowGrad.addColorStop(0.45, "rgba(22, 163, 74, 0.22)");
        meadowGrad.addColorStop(1, "rgba(15, 81, 50, 0.26)");
        ctx.fillStyle = meadowGrad;
        ctx.fillRect(-400, h * 0.55, w + 800, h * 0.65 + 600);

        // Sedikit cahaya pagi hangat menyentuh permukaan bukit
        if (mornE > 0) {
          const hillWarm = ctx.createLinearGradient(0, h * 0.64, 0, h);
          hillWarm.addColorStop(0, `rgba(253, 224, 71, ${mornE * 0.14})`);
          hillWarm.addColorStop(1, "transparent");
          ctx.fillStyle = hillWarm;
          ctx.fillRect(-400, h * 0.55, w + 800, h * 0.65 + 600);
        }

        grassNodes.forEach((g) => {
          const sway =
            Math.sin(totalTime * 1.7 + g.phase) * (2.8 + windT * 2.6) +
            windT * 3.5;
          if (g.kind === "grass") {
            ctx.strokeStyle = g.greenCol;
            ctx.globalAlpha = 0.72 * stageFade;
            ctx.lineWidth = 1.5;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(g.x, g.y);
            ctx.quadraticCurveTo(
              g.x - 6,
              g.y - g.h * 0.5,
              g.x - 9 + sway * 0.7,
              g.y - g.h * 0.85,
            );
            ctx.moveTo(g.x, g.y);
            ctx.quadraticCurveTo(
              g.x + 2 * g.flip,
              g.y - g.h * 0.55,
              g.x + 4 * g.flip + sway,
              g.y - g.h,
            );
            ctx.moveTo(g.x, g.y);
            ctx.quadraticCurveTo(
              g.x + 7,
              g.y - g.h * 0.45,
              g.x + 10 + sway * 0.7,
              g.y - g.h * 0.75,
            );
            ctx.stroke();
            ctx.globalAlpha = stageFade;
            return;
          }
          ctx.save();
          ctx.globalAlpha = stageFade;
          ctx.translate(g.x, g.y);
          ctx.rotate(sway * 0.015);
          const fSc = g.flowerScale || 0.8;
          ctx.scale(fSc, fSc);
          drawGardenFlower(ctx, 0, -38, {
            petalColor: g.petalCol,
            centerColor: g.centerCol,
            innerDotColor: g.innerDotCol,
            stemColor: g.stemCol,
            type: g.kind,
            scale: 1,
            hasSecondLeaf: g.hasSecondLeaf,
          });
          ctx.restore();
        });
        ctx.restore();

        // Garis tepi bukit halus
        ctx.strokeStyle = `rgba(134, 239, 172, ${0.18 * stageFade})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(0, act6HillY(0));
        for (let i = 1; i <= 24; i++) {
          const gx = (i / 24) * w;
          ctx.lineTo(gx, act6HillY(gx));
        }
        ctx.stroke();

        const minDim8 = Math.min(w, h);
        const sc8 =
          minDim8 < 450
            ? 0.64
            : minDim8 < 620
              ? 0.74
              : minDim8 < 820
                ? 0.88
                : 1;

        // Pesawat kertas POV samping yang sudah mendarat di Babak 6 tetap dipertahankan di sisi kiri bukit
        const planeX8 = cx - Math.min(115, w * 0.16);
        const planeY8 = act6HillY(planeX8) + 12 * sc8;
        ctx.save();
        ctx.fillStyle = `rgba(2, 6, 23, ${0.38 * stageFade})`;
        ctx.beginPath();
        ctx.ellipse(
          planeX8,
          planeY8 + 7 * sc8,
          20 * sc8,
          5.2 * sc8,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        ctx.restore();
        drawSideAirplane(ctx, planeX8, planeY8, -0.05, 1.28 * sc8, stageFade);

        // Hewan-hewan taman tetap ada di sisi kiri & kanan bukit (tidak melintasi jalur tengah)
        updateAndDrawGardenAnimals(dt, stageFade, true);

        // Bunga mawar dari Babak 7 yang kini sudah mekar penuh di atas bukit
        drawSingleRose(ctx, roseX, roseY, 0.25 * sc8, 1, stageFade);
        ctx.restore();

        const launchX = cx;
        const launchY = h * 0.8;
        const maxPull = Math.min(130, Math.min(w, h) * 0.22);

        // 2. Setelah zoom-out selesai (2.0s), lentera turun perlahan dengan posisi & kecepatan berbeda namun tiba bersamaan (4.5s)
        const descendU = Math.max(0, Math.min(1, (act8Intro - 2.0) / 2.5));
        ctx.save();
        ctx.globalAlpha = stageFade;
        act8Targets.forEach((t, idx) => {
          if (t.lit) return;
          const powExp = 2.1 + (idx % 4) * 0.48;
          const descendE = 1 - Math.pow(1 - descendU, powExp);
          const startY = -48 - ((idx * 37) % 115);
          t.x = t.baseX + Math.sin(totalTime * 1.1 + t.phase) * t.swayAmp;
          t.y =
            lerp(startY, t.baseY, descendE) +
            Math.cos(totalTime * 1.4 + t.phase) * t.bobAmp * descendE;

          // Aura redup penanda target lentera
          const tg = ctx.createRadialGradient(t.x, t.y, 2, t.x, t.y, t.r * 1.4);
          tg.addColorStop(0, "rgba(253, 186, 116, 0.2)");
          tg.addColorStop(1, "transparent");
          ctx.fillStyle = tg;
          ctx.beginPath();
          ctx.arc(t.x, t.y, t.r * 1.4, 0, Math.PI * 2);
          ctx.fill();

          // Siluet lentera yang belum menyala
          ctx.save();
          ctx.translate(t.x, t.y);
          ctx.scale(t.s, t.s);
          ctx.fillStyle = "rgba(30, 27, 52, 0.72)";
          ctx.strokeStyle = "rgba(253, 186, 116, 0.45)";
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(-11, -14);
          ctx.quadraticCurveTo(-14, 0, -9, 13);
          ctx.lineTo(9, 13);
          ctx.quadraticCurveTo(14, 0, 11, -14);
          ctx.quadraticCurveTo(0, -18, -11, -14);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Titik sumbu kecil di tengah bawah lentera
          ctx.fillStyle = `rgba(254, 240, 138, ${0.4 + 0.3 * Math.sin(totalTime * 4 + t.phase)})`;
          ctx.beginPath();
          ctx.arc(0, 9, 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        });
        ctx.restore();

        // 3. Setelah semua lentera turun (4.5s), baru munculkan ketapel; beri jeda 0.9s lalu memudar perlahan (0.9s - 2.1s) saat cutscene mulai
        const slingshotIn = Math.max(0, Math.min(1, (act8Intro - 4.5) / 0.7));
        const slingshotOut =
          act8Cutscene > 0
            ? 1 - Math.max(0, Math.min(1, (act8Cutscene - 0.9) / 1.2))
            : 1;
        const slingshotAlpha = slingshotIn * slingshotOut;
        if (!isTransitioning && act8Count < 7 && slingshotAlpha >= 0.85) {
          if (input.isDown) {
            if (!act8Aiming) {
              act8Aiming = true;
              SFX.slingshotPull();
              const nearLauncher =
                Math.hypot(input.x - launchX, input.y - launchY) < 95;
              act8DragStartX = nearLauncher ? launchX : input.x;
              act8DragStartY = nearLauncher ? launchY : input.y;
            }
            const prevTension = Math.hypot(act8PullX, act8PullY) / maxPull;
            let dx = act8DragStartX - input.x;
            let dy = act8DragStartY - input.y;
            const rawDist = Math.hypot(dx, dy);
            if (rawDist > maxPull) {
              dx = (dx / rawDist) * maxPull;
              dy = (dy / rawDist) * maxPull;
            }
            if (prevTension < 0.55 && Math.min(1, rawDist / maxPull) >= 0.55) {
              SFX.slingshotStretch();
            }
            act8PullX = dx;
            act8PullY = dy;
          } else if (act8Aiming) {
            const pullDist = Math.hypot(act8PullX, act8PullY);
            if (pullDist > 18) {
              const power = lerp(440, 1020, pullDist / maxPull);
              const vx = (act8PullX / pullDist) * power;
              const vy = (act8PullY / pullDist) * power;
              act8Sparks.push({
                x: launchX,
                y: launchY,
                vx,
                vy,
                trail: [],
                life: 3.5,
              });
              act8Recoil = 1;
              SFX.slingshotRelease();
            }
            act8Aiming = false;
            act8PullX = 0;
            act8PullY = 0;
          }
        } else {
          act8Aiming = false;
        }

        // Gambar pelontar ketapel bercahaya (muncul perlahan setelah lentera turun, memudar mulus saat cutscene penutup)
        act8Recoil = Math.max(0, act8Recoil - dt * 5.2);
        if (!isTransitioning && slingshotAlpha > 0.01) {
          ctx.save();
          ctx.globalAlpha = stageFade * slingshotAlpha;
          ctx.translate(launchX, launchY);
          ctx.scale(sc8, sc8);
          ctx.translate(-launchX, -launchY);
          const pullDist = act8Aiming ? Math.hypot(act8PullX, act8PullY) : 0;
          const tension = Math.min(1, pullDist / maxPull);
          const tilt = act8Aiming
            ? Math.max(
                -0.28,
                Math.min(0.28, (act8PullX / Math.max(1, maxPull)) * 0.28),
              )
            : Math.sin(act8Recoil * Math.PI * 3) * act8Recoil * 0.08;
          const recoilSnap =
            act8Recoil > 0
              ? Math.sin(act8Recoil * Math.PI * 4) * act8Recoil * 10
              : 0;
          const leftForkX = launchX - 24;
          const rightForkX = launchX + 24;
          const forkY = launchY - 4;
          const idleBob = act8Aiming ? 0 : Math.sin(totalTime * 3.2) * 2.5;
          const tremorX = tension > 0.85 ? Math.sin(totalTime * 60) * 1.4 : 0;
          const tremorY = tension > 0.85 ? Math.cos(totalTime * 52) * 1.4 : 0;
          const sparkX =
            (act8Aiming ? launchX - act8PullX * 0.54 : launchX) + tremorX;
          const sparkY =
            (act8Aiming
              ? launchY - act8PullY * 0.54
              : forkY + idleBob - recoilSnap) + tremorY;

          // Pendar hangat di sekitar pangkal ketapel
          const baseGlow = ctx.createRadialGradient(
            launchX,
            launchY + 8,
            4,
            launchX,
            launchY + 8,
            64 + tension * 28,
          );
          baseGlow.addColorStop(
            0,
            `rgba(251, 146, 60, ${0.24 + tension * 0.25})`,
          );
          baseGlow.addColorStop(0.55, "rgba(253, 224, 71, 0.09)");
          baseGlow.addColorStop(1, "transparent");
          ctx.fillStyle = baseGlow;
          ctx.beginPath();
          ctx.arc(launchX, launchY + 8, 64 + tension * 28, 0, Math.PI * 2);
          ctx.fill();

          // Hitung posisi ujung cabang setelah kemiringan (tilt)
          const pivotY = launchY + 34;
          const rotPt = (px, py) => {
            const dx = px - launchX;
            const dy = py - pivotY;
            const c = Math.cos(tilt),
              s = Math.sin(tilt);
            return {
              x: launchX + dx * c - dy * s,
              y: pivotY + dx * s + dy * c,
            };
          };
          const lf = rotPt(leftForkX, forkY);
          const rf = rotPt(rightForkX, forkY);

          // Tali ketapel elastis belakang (tali energi emas berlapis + pantulan recoil)
          ctx.lineCap = "round";
          if (act8Aiming && pullDist > 8) {
            ctx.strokeStyle = `rgba(251, 146, 60, ${0.32 + tension * 0.45})`;
            ctx.lineWidth = 6.2;
            ctx.beginPath();
            ctx.moveTo(lf.x, lf.y);
            ctx.lineTo(sparkX, sparkY);
            ctx.lineTo(rf.x, rf.y);
            ctx.stroke();

            ctx.strokeStyle = `rgba(254, 249, 195, ${0.62 + tension * 0.38})`;
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            ctx.moveTo(lf.x, lf.y);
            ctx.lineTo(sparkX, sparkY);
            ctx.lineTo(rf.x, rf.y);
            ctx.stroke();
          } else {
            ctx.strokeStyle = "rgba(253, 224, 71, 0.45)";
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            ctx.moveTo(lf.x, lf.y);
            ctx.quadraticCurveTo(
              launchX,
              forkY + 8 + idleBob * 0.4 - recoilSnap * 1.4,
              rf.x,
              rf.y,
            );
            ctx.stroke();
          }

          // Gagang ketapel Y-frame (miring mengikuti arah bidik)
          ctx.save();
          ctx.translate(launchX, pivotY);
          ctx.rotate(tilt);
          ctx.translate(-launchX, -pivotY);

          const traceSlingshotFrame = () => {
            ctx.beginPath();
            ctx.moveTo(launchX, launchY + 36);
            ctx.lineTo(launchX, launchY + 13);
            ctx.quadraticCurveTo(launchX - 15, launchY + 10, leftForkX, forkY);
            ctx.moveTo(launchX, launchY + 13);
            ctx.quadraticCurveTo(launchX + 15, launchY + 10, rightForkX, forkY);
          };

          // Shadow outline gagang
          ctx.lineJoin = "round";
          ctx.strokeStyle = "rgba(20, 12, 8, 0.94)";
          ctx.lineWidth = 10.5;
          traceSlingshotFrame();
          ctx.stroke();

          // Badan kayu 3D gradasi hangat
          const woodG = ctx.createLinearGradient(
            leftForkX,
            forkY,
            rightForkX,
            launchY + 36,
          );
          woodG.addColorStop(0, "#d97706");
          woodG.addColorStop(0.45, "#92400e");
          woodG.addColorStop(1, "#78350f");
          ctx.strokeStyle = woodG;
          ctx.lineWidth = 6.8;
          traceSlingshotFrame();
          ctx.stroke();

          // Highlight kilau kayu & tepi emas
          ctx.strokeStyle = `rgba(253, 230, 138, ${0.46 + tension * 0.35})`;
          ctx.lineWidth = 1.5;
          traceSlingshotFrame();
          ctx.stroke();

          // Balutan kulit pada gagang bawah
          for (let g = 0; g < 4; g++) {
            const gy = launchY + 19 + g * 4.2;
            ctx.strokeStyle = g % 2 === 0 ? "#451a03" : "#b45309";
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(launchX - 3.6, gy);
            ctx.lineTo(launchX + 3.6, gy + 1.4);
            ctx.stroke();
          }

          // Cincin pengikat emas di kedua ujung cabang ketapel
          [leftForkX, rightForkX].forEach((fx) => {
            ctx.fillStyle = "#fbbf24";
            ctx.strokeStyle = "#451a03";
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.arc(fx, forkY, 3.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            const fg = ctx.createRadialGradient(fx, forkY, 1, fx, forkY, 9);
            fg.addColorStop(0, "rgba(254, 249, 195, 0.9)");
            fg.addColorStop(0.5, "rgba(251, 191, 36, 0.45)");
            fg.addColorStop(1, "transparent");
            ctx.fillStyle = fg;
            ctx.beginPath();
            ctx.arc(fx, forkY, 9, 0, Math.PI * 2);
            ctx.fill();
          });
          ctx.restore();

          // Meter daya lengkung di pangkal ketapel saat menarik
          if (act8Aiming && pullDist > 12) {
            ctx.strokeStyle = `rgba(253, 224, 71, ${0.35 + tension * 0.55})`;
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.arc(
              launchX,
              launchY + 12,
              34,
              Math.PI * 0.72,
              Math.PI * 0.72 + tension * Math.PI * 1.56,
            );
            ctx.stroke();
          }

          // Garis bidik lintasan lengkung + titik target tipis
          if (act8Aiming && pullDist > 18) {
            const power = lerp(440, 1020, tension);
            const pvx = (act8PullX / pullDist) * power;
            const pvy = (act8PullY / pullDist) * power;
            let lastPx = launchX,
              lastPy = launchY;
            for (let step = 1; step <= 14; step++) {
              const tSim = step * 0.048;
              const px = launchX + pvx * tSim;
              const py = launchY + pvy * tSim + 0.5 * 220 * tSim * tSim;
              if (py > h) break;
              lastPx = px;
              lastPy = py;
              const dotA = (1 - step / 15) * (0.45 + tension * 0.45);
              ctx.fillStyle = `rgba(254, 249, 195, ${dotA})`;
              ctx.beginPath();
              ctx.arc(px, py, Math.max(1.1, 2.8 - step * 0.12), 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.strokeStyle = `rgba(254, 240, 138, ${0.28 + tension * 0.25})`;
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.arc(lastPx, lastPy, 7, 0, Math.PI * 2);
            ctx.stroke();
          } else if (!act8Aiming) {
            // Cincin denyut ajakan menarik saat ketapel diam
            const pulseR = 16 + ((totalTime * 18) % 16);
            const pulseA = Math.max(0, 1 - (pulseR - 16) / 16) * 0.38;
            ctx.strokeStyle = `rgba(254, 240, 138, ${pulseA})`;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.arc(sparkX, sparkY, pulseR, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Kantong kulit penahan bola api saat ditarik
          if (act8Aiming && pullDist > 8) {
            const pullAng = Math.atan2(act8PullY, act8PullX);
            ctx.save();
            ctx.translate(sparkX, sparkY);
            ctx.rotate(pullAng);
            ctx.fillStyle = "#78350f";
            ctx.strokeStyle = "#fbbf24";
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(0, 0, 10.5, Math.PI * 0.5, Math.PI * 1.5);
            ctx.quadraticCurveTo(-5, 0, 0, 10.5);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }

          // Bola percikan api utama
          const sparkR = 20 + tension * 11;
          const sg = ctx.createRadialGradient(
            sparkX,
            sparkY,
            1.5,
            sparkX,
            sparkY,
            sparkR,
          );
          sg.addColorStop(0, "rgba(255, 255, 255, 1)");
          sg.addColorStop(0.32, "rgba(254, 240, 138, 0.92)");
          sg.addColorStop(0.65, "rgba(251, 146, 60, 0.46)");
          sg.addColorStop(1, "transparent");
          ctx.fillStyle = sg;
          ctx.beginPath();
          ctx.arc(sparkX, sparkY, sparkR, 0, Math.PI * 2);
          ctx.fill();

          // Partikel kecil berputar di sekitar bola api saat ditarik
          if (act8Aiming && tension > 0.35) {
            for (let m = 0; m < 4; m++) {
              const ma = totalTime * 7 + (m / 4) * Math.PI * 2;
              const mx = sparkX + Math.cos(ma) * (11 + tension * 5);
              const my = sparkY + Math.sin(ma) * (11 + tension * 5);
              ctx.fillStyle = `rgba(255, 251, 235, ${0.6 * tension})`;
              ctx.beginPath();
              ctx.arc(mx, my, 1.5, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.restore();
        }

        // Update & gambar proyektil percikan api yang melesat
        for (let i = act8Sparks.length - 1; i >= 0; i--) {
          const sp = act8Sparks[i];
          sp.life -= dt;
          sp.vy += 220 * dt;
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
          sp.trail.push({ x: sp.x, y: sp.y });
          if (sp.trail.length > 10) sp.trail.shift();

          if (Math.random() < 0.45) {
            embers.push({
              x: sp.x + rand(-3, 3),
              y: sp.y + rand(-3, 3),
              vx: rand(-20, 20),
              vy: rand(-20, 20),
              a: 0.75,
              s: rand(1.0, 2.0),
            });
          }

          // Cek tumbukan dengan lentera target
          act8Targets.forEach((t) => {
            if (t.lit) return;
            if (Math.hypot(sp.x - t.x, sp.y - t.y) <= t.r + 16) {
              t.lit = true;
              act8Count++;
              sp.vx *= 0.86;
              sp.vy *= 0.86;
              const l = new SkyLantern(
                t.x,
                t.y,
                Math.floor(rand(0, 3)),
                sp.vx * 0.08,
                16,
              );
              l.a = 0.96;
              l.s = t.s;
              lanterns.push(l);
              shockwaves.push({ x: t.x, y: t.y, r: 10, a: 0.8 });
              SFX.paperBurn();
              SFX.orbCatch(act8Count);
              for (let k = 0; k < 22; k++) {
                const ang = (k / 22) * Math.PI * 2 + rand(-0.1, 0.1);
                const spd = rand(35, 110);
                embers.push({
                  x: t.x,
                  y: t.y,
                  vx: Math.cos(ang) * spd,
                  vy: Math.sin(ang) * spd,
                  a: 0.95,
                  s: rand(1.4, 2.8),
                });
              }
            }
          });

          // Gambar jejak komet percikan api
          for (let ti = 0; ti < sp.trail.length; ti++) {
            const pt = sp.trail[ti];
            const frac = (ti + 1) / sp.trail.length;
            ctx.fillStyle = `rgba(254, 240, 138, ${frac * 0.55 * stageFade})`;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 4.5 * frac, 0, Math.PI * 2);
            ctx.fill();
          }
          const pg = ctx.createRadialGradient(sp.x, sp.y, 1, sp.x, sp.y, 18);
          pg.addColorStop(0, "rgba(255, 255, 255, 1)");
          pg.addColorStop(0.4, "rgba(253, 224, 71, 0.85)");
          pg.addColorStop(1, "transparent");
          ctx.fillStyle = pg;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 18, 0, Math.PI * 2);
          ctx.fill();

          if (
            sp.life <= 0 ||
            sp.x < -50 ||
            sp.x > w + 50 ||
            sp.y < -80 ||
            sp.y > h + 50
          ) {
            act8Sparks.splice(i, 1);
          }
        }

        for (let i = shockwaves.length - 1; i >= 0; i--) {
          const sw = shockwaves[i];
          sw.r += 75 * dt;
          sw.a -= dt * 0.95;
          if (sw.a <= 0) shockwaves.splice(i, 1);
          else {
            ctx.strokeStyle = `rgba(254, 240, 138, ${sw.a})`;
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        for (let i = lanterns.length - 1; i >= 0; i--) {
          let l = lanterns[i];
          l.update(dt);
          if (isTransitioning) l.a = Math.max(0, l.a - dt * 1.15);
          l.draw(ctx);
          if (!isTransitioning && Math.random() < 0.16)
            embers.push({
              x: l.x + rand(-10, 10),
              y: l.y + 15,
              vx: rand(-15, 15),
              vy: rand(-25, -10),
              a: 0.8,
              s: rand(0.8, 1.6),
            });
          if (l.y < -150 || (isTransitioning && l.a <= 0.01))
            lanterns.splice(i, 1);
        }
        for (let i = embers.length - 1; i >= 0; i--) {
          let e = embers[i];
          e.x += e.vx * dt;
          e.y += e.vy * dt;
          e.a -= dt * (isTransitioning ? 1.2 : 0.5);
          ctx.fillStyle = e.isPetal
            ? `rgba(${e.col},${e.a})`
            : `rgba(254,240,138,${e.a})`;
          ctx.beginPath();
          if (e.isPetal) {
            ctx.ellipse(
              e.x,
              e.y,
              e.s,
              e.s * 0.6,
              totalTime + e.x * 0.02,
              0,
              Math.PI * 2,
            );
          } else {
            ctx.arc(e.x, e.y, e.s, 0, Math.PI * 2);
          }
          ctx.fill();
          if (e.a <= 0) embers.splice(i, 1);
        }

        // Cutscene Babak 8 -> 9: jeda sejenak & ketapel memudar -> karakter jalan membelakangi user naik ke bukit -> POV samping & monolog -> sunrise -> angin pagi sepoi-sepoi
        if (act8Cutscene > 0) {
          act8Cutscene += dt;
          const charX = cx - 24;
          const charY = act6HillY(charX) + 8;

          // Angin pagi berhembus pelan nan sejuk (24.8s - 29.0s)
          if (windT > 0) {
            ctx.save();
            ctx.lineCap = "round";
            for (let wi = 0; wi < 8; wi++) {
              const spd = 155 + (wi % 4) * 32;
              const wx = ((totalTime * spd + wi * 165) % (w + 280)) - 200;
              const wy =
                h * (0.24 + wi * 0.072) +
                Math.sin(totalTime * 1.8 + wi * 1.1) * 10;
              const wLen = 85 + (wi % 3) * 38;
              const wg = ctx.createLinearGradient(wx, wy, wx + wLen, wy);
              const wAlpha = windT * (0.22 + (wi % 3) * 0.07) * stageFade;
              wg.addColorStop(0, "transparent");
              wg.addColorStop(0.35, `rgba(255, 251, 235, ${wAlpha})`);
              wg.addColorStop(0.75, `rgba(224, 242, 254, ${wAlpha * 0.85})`);
              wg.addColorStop(1, "transparent");
              ctx.strokeStyle = wg;
              ctx.lineWidth = 1.2 + (wi % 2) * 0.55;
              ctx.beginPath();
              ctx.moveTo(wx, wy);
              ctx.bezierCurveTo(
                wx + wLen * 0.33,
                wy - 10,
                wx + wLen * 0.66,
                wy + 8,
                wx + wLen,
                wy - 3,
              );
              ctx.stroke();
            }
            ctx.restore();

            if (embers.length < 56 && Math.random() < 0.45) {
              embers.push({
                x: -12,
                y: rand(h * 0.2, act6HillY(cx) + 46),
                vx: rand(75, 145),
                vy: rand(-16, 12),
                a: 0.85,
                s: rand(2.6, 4.6),
                isPetal: true,
                col:
                  Math.random() > 0.4
                    ? "249, 168, 212"
                    : Math.random() > 0.5
                      ? "255, 251, 235"
                      : "186, 230, 253",
              });
            }
          }

          // Fase 1 (2.1s - 4.9s): Karakter berjalan dari tengah bawah menuju ujung tengah bukit (membelakangi user)
          if (act8Cutscene >= 2.1 && act8Cutscene < 4.9) {
            const walkU = (act8Cutscene - 2.1) / 2.8;
            const walkE = walkU * walkU * (3 - 2 * walkU);
            const bx = lerp(cx - 8, charX, walkE);
            const by = lerp(h + 24, charY, walkE);
            const bScale = lerp(1.85, 1.48, walkE);
            const step = Math.sin(act8Cutscene * 8.5);
            const bAlpha = Math.min(1, (act8Cutscene - 2.1) / 0.5) * stageFade;

            ctx.save();
            ctx.globalAlpha = bAlpha;
            ctx.translate(bx, by + Math.abs(step) * -1.8);
            ctx.scale(bScale, bScale);

            // Bayangan di bawah kaki
            ctx.fillStyle = "rgba(2, 6, 23, 0.4)";
            ctx.beginPath();
            ctx.ellipse(0, 18, 12, 4, 0, 0, Math.PI * 2);
            ctx.fill();

            // Kaki kiri & kanan membelakangi kamera
            ctx.fillStyle = "#1e293b";
            ctx.beginPath();
            ctx.ellipse(
              -4,
              15 - Math.max(0, step) * 3.2,
              3.6,
              2.2,
              0,
              0,
              Math.PI * 2,
            );
            ctx.ellipse(
              4,
              15 - Math.max(0, -step) * 3.2,
              3.6,
              2.2,
              0,
              0,
              Math.PI * 2,
            );
            ctx.fill();

            // Mantel/gaun A-line berpinggang dari belakang
            const backDressG = ctx.createLinearGradient(0, -10, 0, 11);
            backDressG.addColorStop(0, "#fbcfe8");
            backDressG.addColorStop(0.45, "#be185d");
            backDressG.addColorStop(1, "#831843");
            ctx.fillStyle = backDressG;
            ctx.beginPath();
            ctx.moveTo(-9, 11);
            ctx.lineTo(-4.5, -10);
            ctx.lineTo(4.5, -10);
            ctx.lineTo(9, 11);
            ctx.closePath();
            ctx.fill();

            // Tas ransel kulit kecil di punggung
            ctx.fillStyle = "#92400e";
            ctx.strokeStyle = "rgba(251, 191, 36, 0.55)";
            ctx.lineWidth = 1.0;
            ctx.beginPath();
            ctx.roundRect(-5, -5.5, 10, 10, 2.5);
            ctx.fill();
            ctx.stroke();

            // Syal rajut melingkar & ekor pita syal berkibar pelan dari belakang
            ctx.fillStyle = "#fbbf24";
            ctx.beginPath();
            ctx.roundRect(-4.8, -10.8, 9.6, 2.4, 1.2);
            ctx.fill();
            ctx.fillStyle = "#f59e0b";
            ctx.beginPath();
            ctx.moveTo(1.5, -9.5);
            ctx.quadraticCurveTo(6.8, -6.5, 6.5 + step * 2.2, 0.5);
            ctx.lineTo(4.2 + step * 2.2, 1.2);
            ctx.quadraticCurveTo(4.4, -5.5, 0.2, -8.8);
            ctx.closePath();
            ctx.fill();

            // Lentera kecil menyala di tangan kanan saat mendaki bukit dari belakang
            const bLx = 10.5;
            const bLy = 1.5 + Math.sin(act8Cutscene * 8.5) * 0.8;
            const bGlow = ctx.createRadialGradient(bLx, bLy, 1, bLx, bLy, 18);
            bGlow.addColorStop(0, "rgba(255, 251, 235, 0.75)");
            bGlow.addColorStop(0.45, "rgba(254, 240, 138, 0.28)");
            bGlow.addColorStop(1, "transparent");
            ctx.fillStyle = bGlow;
            ctx.beginPath();
            ctx.arc(bLx, bLy, 18, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = "rgba(254, 240, 138, 0.48)";
            ctx.strokeStyle = "#fde047";
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.roundRect(bLx - 2.8, bLy - 3.5, 5.6, 7.0, 1.2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = "#fffbeb";
            ctx.beginPath();
            ctx.arc(bLx, bLy, 1.9, 0, Math.PI * 2);
            ctx.fill();

            // Rambut panjang bergelombang & pita rambut dari belakang
            ctx.fillStyle = "#291d18";
            ctx.beginPath();
            ctx.arc(0, -16.5, 6.4, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(-6.2, -16);
            ctx.quadraticCurveTo(-7.5, -6, -4.5 + step * 1.2, -1);
            ctx.quadraticCurveTo(0, 1, 4.5 + step * 1.2, -1);
            ctx.quadraticCurveTo(7.5, -6, 6.2, -16);
            ctx.closePath();
            ctx.fill();

            ctx.fillStyle = "#f472b6";
            ctx.beginPath();
            ctx.ellipse(0, -12.5, 2.4, 1.3, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }

          // Fase 2 (4.9s+): Pertama melihat ke kiri ke arah pesawat kertas -> lalu berbalik ke kanan melanjutkan monolog
          if (act8Cutscene >= 18.0 && act8Cutscene - dt < 18.0) {
            SFX.exhale();
          }
          if (act8Cutscene >= 26.9 && act8Cutscene - dt < 26.9) {
            SFX.swellPad(0.34);
          }
          if (act8Cutscene >= 4.9) {
            const sideA = Math.min(1, (act8Cutscene - 4.9) / 0.35) * stageFade;
            const facing = act8Cutscene < 8.0 ? -1 : 1;
            const sighPhase =
              act8Cutscene >= 18.0 && act8Cutscene <= 22.5
                ? Math.sin(((act8Cutscene - 18.0) / 4.5) * Math.PI)
                : 0;
            const lSwing8 =
              Math.sin(totalTime * 2.4) * 0.16 +
              windT * (0.35 + Math.sin(totalTime * 5.5) * 0.18);

            drawTraveler(ctx, charX, charY + sighPhase * 1.4, {
              armRaise: windT > 0 ? 0.14 : 0.08,
              lean: sighPhase * 0.09 + windT * 0.06,
              walkAmp: windT * 1.25,
              hasSatchel: true,
              hasLantern: true,
              lanternSwing: lSwing8,
              facing,
              alpha: sideA,
            });
          }

          const bFade = (t0, t1) => {
            if (act8Cutscene < t0 || act8Cutscene > t1 || isTransitioning)
              return 0;
            if (act8Cutscene < t0 + 0.5) return (act8Cutscene - t0) / 0.5;
            if (act8Cutscene > t1 - 0.5)
              return Math.max(0, (t1 - act8Cutscene) / 0.5);
            return 1;
          };

          const bubbles8 = [
            [5.1, 7.8, "Loh heh?"],
            [8.4, 12.0, "Akhirnya sampai juga..."],
            [
              12.6,
              17.4,
              "Aku bingung kenapa aku kesini, but yeah cacing-cacing naga-naga",
            ],
            [18.0, 22.5, "Hufft..."],
            [23.1, 26.9, "Tapi setidaknya aku berhasil sampai sini..."],
            [30.5, 35.0, "Syukurlah, masih tepat waktu untuk matahari terbit"],
          ];
          bubbles8.forEach(([t0, t1, txt]) => {
            const a = bFade(t0, t1);
            if (a > 0.01) drawSpeechBubble(ctx, charX, charY - 56, txt, a);
          });

          // Penjelas aksi mengernyitkan dahi saat melihat pesawat kertas di kiri (5.2s - 7.7s)
          const frownA = bFade(5.2, 7.7);
          if (frownA > 0.01) {
            ctx.save();
            ctx.globalAlpha = frownA * 0.92;
            ctx.fillStyle = "rgba(226, 232, 240, 0.92)";
            ctx.font = 'italic 400 11.5px "Inter", sans-serif';
            ctx.textAlign = "center";
            ctx.fillText("*mengernyitkan dahi*", charX, charY - 88);
            ctx.restore();
          }

          // Penjelas aksi menghela nafas lebih lama (18.1s - 22.4s)
          const sighA = bFade(18.1, 22.4);
          if (sighA > 0.01) {
            ctx.save();
            ctx.globalAlpha = sighA * 0.92;
            ctx.fillStyle = "rgba(226, 232, 240, 0.92)";
            ctx.font = 'italic 400 11.5px "Inter", sans-serif';
            ctx.textAlign = "center";
            ctx.fillText("*menghela nafas*", charX, charY - 88);
            ctx.restore();
          }

          // Penjelas angin pagi (35.0s - 39.2s)
          const windCapA = bFade(35.0, 39.2);
          if (windCapA > 0.01) {
            ctx.save();
            ctx.globalAlpha = windCapA * 0.95;
            ctx.fillStyle = "rgba(255, 251, 235, 0.95)";
            ctx.font = 'italic 400 12.5px "Inter", sans-serif';
            ctx.textAlign = "center";
            ctx.fillText(
              "*angin pagi berhembus pelan nan sejuk*",
              charX,
              charY - 58,
            );
            ctx.restore();
          }
        }

        ctx.restore(); // Tutup transformasi zoom-out kamera Babak 8

        if (act8Intro < 4.5 || act8Cutscene > 0) {
          uiStatus.classList.remove("visible");
        } else {
          setStatus(`LENTERA DINYALAKAN: ${Math.min(act8Count, 7)} / 7`);
        }
        if (
          act8Count >= 7 &&
          actTextFinished &&
          actTime > 6 &&
          act8Cutscene === 0 &&
          !isTransitioning
        ) {
          act8Cutscene = 0.01;
        }
        if (act8Cutscene >= 39.6 && !isTransitioning) {
          advanceAct(1200);
        }
      }

      function runAct9(dt) {
        const enterFade = Math.min(1, actTime * 1.25);
        const exitFade = isTransitioning
          ? Math.max(0, 1 - transProg * 1.35)
          : 1;
        const vx = cx,
          vy = h * 0.56;
        const targetCount = Math.max(1, petals.length);
        const gatheredCount = petals.filter((p) => p.gathered).length;
        const prog = Math.min(1, gatheredCount / targetCount);

        if (prog >= 1) act9Bloom = lerp(act9Bloom, 1, dt * 1.8);
        if (isTransitioning) act9Bloom = Math.min(2.2, act9Bloom + dt * 1.5);

        // Pita angin artistik dengan lengkungan spiral lembut & partikel udara di langit biru cerah
        ctx.save();
        ctx.globalAlpha = enterFade * exitFade;
        ctx.lineCap = "round";

        // Awan tipis cerah bergerak pelan searah angin
        for (let cIdx = 0; cIdx < 3; cIdx++) {
          const cw = 210 + cIdx * 45;
          const cxCloud =
            ((totalTime * (14 + cIdx * 5) + cIdx * 360) % (w + cw * 2)) - cw;
          const cyCloud = h * (0.2 + cIdx * 0.14);
          const cgCloud = ctx.createLinearGradient(
            cxCloud - cw * 0.5,
            cyCloud,
            cxCloud + cw * 0.5,
            cyCloud,
          );
          cgCloud.addColorStop(0, "transparent");
          cgCloud.addColorStop(0.5, "rgba(255, 255, 255, 0.12)");
          cgCloud.addColorStop(1, "transparent");
          ctx.fillStyle = cgCloud;
          ctx.beginPath();
          ctx.ellipse(
            cxCloud,
            cyCloud,
            cw * 0.5,
            16 + cIdx * 4,
            0,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }

        // Pita embusan angin sepoi dengan ujung ikal lembut
        for (let wIdx = 0; wIdx < 7; wIdx++) {
          const wy =
            h * (0.18 + wIdx * 0.11) +
            Math.sin(totalTime * 0.85 + wIdx * 1.4) * 14;
          const streamLen = 220 + (wIdx % 3) * 65;
          const spd = 48 + wIdx * 12;
          const drift =
            ((totalTime * spd + wIdx * 230) % (w + streamLen + 180)) -
            streamLen -
            90;
          const wg = ctx.createLinearGradient(drift, wy, drift + streamLen, wy);
          wg.addColorStop(0, "transparent");
          wg.addColorStop(
            0.22,
            `rgba(255, 255, 255, ${0.18 + (wIdx % 2) * 0.08})`,
          );
          wg.addColorStop(
            0.68,
            `rgba(224, 242, 254, ${0.28 + (wIdx % 2) * 0.08})`,
          );
          wg.addColorStop(1, "transparent");

          // Garis utama angin
          ctx.strokeStyle = wg;
          ctx.lineWidth = 2.1 - (wIdx % 2) * 0.45;
          ctx.beginPath();
          let endX = drift,
            endY = wy;
          for (let s = 0; s <= 22; s++) {
            const t = s / 22;
            const sx = drift + t * streamLen;
            const sy =
              wy +
              Math.sin(t * Math.PI * 2.1 + totalTime * 2.1 + wIdx) *
                (8 + (wIdx % 2) * 4);
            if (s === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
            endX = sx;
            endY = sy;
          }
          ctx.stroke();

          // Ujung ikal angin tipis (wind curl) di sebagian pita
          if (wIdx % 2 === 0) {
            ctx.strokeStyle = `rgba(255, 255, 255, 0.16)`;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            const curlR = 9 + (wIdx % 3) * 3;
            ctx.arc(
              endX - streamLen * 0.16,
              endY - curlR,
              curlR,
              Math.PI * 0.5,
              Math.PI * 2.25,
            );
            ctx.stroke();
          }
        }

        // Partikel udara ringan yang terbawa angin ke kanan
        for (let m = 0; m < 18; m++) {
          const mx =
            ((totalTime * (55 + (m % 5) * 18) + m * 137) % (w + 60)) - 30;
          const my =
            h * (0.18 + ((m * 73) % 70) / 100) +
            Math.sin(totalTime * 2 + m) * 8;
          const ma = 0.22 + 0.18 * Math.sin(totalTime * 2.6 + m * 1.3);
          ctx.fillStyle = `rgba(255, 255, 255, ${ma})`;
          ctx.beginPath();
          ctx.ellipse(mx, my, 2.6, 1.0, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // Inti cahaya tujuan yang tumbuh semakin terang saat kelopak menyatu
        const coreR =
          52 +
          prog * 110 +
          act9Bloom * 70 +
          (isTransitioning ? transProg * 140 : 0);
        const cg = ctx.createRadialGradient(vx, vy, 4, vx, vy, coreR);
        cg.addColorStop(
          0,
          `rgba(255, 253, 235, ${Math.min(1, 0.42 + prog * 0.45 + act9Bloom * 0.2) * enterFade})`,
        );
        cg.addColorStop(
          0.45,
          `rgba(254, 240, 138, ${(0.22 + prog * 0.26) * enterFade})`,
        );
        cg.addColorStop(1, "transparent");
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(vx, vy, coreR, 0, Math.PI * 2);
        ctx.fill();

        // Deteksi usapan memutar di sekitar titik tengah & radius putaran pemain
        const maxSwirlRef = Math.max(140, Math.min(w, h) * 0.36);
        if (input.isDown && !isTransitioning) {
          const curAng = Math.atan2(input.y - vy, input.x - vx);
          const prevAng = Math.atan2(input.py - vy, input.px - vx);
          let dAng = curAng - prevAng;
          if (dAng > Math.PI) dAng -= Math.PI * 2;
          if (dAng < -Math.PI) dAng += Math.PI * 2;

          const cursorR = Math.hypot(input.x - vx, input.y - vy);
          if (
            Math.abs(dAng) > 0.005 &&
            Math.hypot(input.x - input.px, input.y - input.py) > 1.0
          ) {
            act9Dir = dAng >= 0 ? 1 : -1;
            act9Vortex = Math.min(
              1,
              act9Vortex + Math.max(0.14, Math.abs(dAng) * 4.0),
            );
            act9SwirlR = lerp(act9SwirlR, Math.max(26, cursorR), dt * 8.5);
          } else {
            act9Vortex = Math.max(0, act9Vortex - dt * 0.45);
          }
          act9Tight = lerp(
            act9Tight,
            act9Vortex > 0.08
              ? Math.max(0, Math.min(1, 1 - (act9SwirlR - 36) / maxSwirlRef))
              : 0,
            dt * 6,
          );
        } else {
          act9Vortex = Math.max(0, act9Vortex - dt * 0.55);
          act9Tight = Math.max(0, act9Tight - dt * 0.7);
        }

        // Cincin lembut penanda titik temu & pusaran angin memutar di tengah
        const ringBaseR =
          44 + Math.sin(totalTime * 2.2) * 4 - prog * 8 - act9Tight * 14;
        ctx.strokeStyle = `rgba(255, 251, 235, ${(0.42 + Math.sin(totalTime * 2.5) * 0.1 + prog * 0.35) * enterFade * exitFade})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(vx, vy, Math.max(18, ringBaseR), 0, Math.PI * 2);
        ctx.stroke();

        if (act9Vortex > 0.04) {
          ctx.save();
          ctx.lineCap = "round";
          const swirlRadius = Math.max(28, act9SwirlR);

          // Kabut cincin angin lembut di tepi pusaran
          const ringGlow = ctx.createRadialGradient(
            vx,
            vy,
            Math.max(4, swirlRadius * 0.55),
            vx,
            vy,
            swirlRadius + 24,
          );
          ringGlow.addColorStop(0, "transparent");
          ringGlow.addColorStop(
            0.75,
            `rgba(224, 242, 254, ${0.12 * act9Vortex * enterFade * exitFade})`,
          );
          ringGlow.addColorStop(1, "transparent");
          ctx.fillStyle = ringGlow;
          ctx.beginPath();
          ctx.arc(vx, vy, swirlRadius + 24, 0, Math.PI * 2);
          ctx.fill();

          // Batas lembut area pusaran angin sesuai radius putaran pemain
          ctx.globalAlpha = act9Vortex * 0.34 * enterFade * exitFade;
          ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
          ctx.lineWidth = 1.2;
          ctx.setLineDash([10, 10]);
          ctx.lineDashOffset = -totalTime * 65 * act9Dir;
          ctx.beginPath();
          ctx.arc(vx, vy, swirlRadius, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          // Aliran pita spiral angin meruncing yang berputar masuk ke tengah
          for (let aIdx = 0; aIdx < 5; aIdx++) {
            const arBase = Math.max(24, swirlRadius * (0.34 + aIdx * 0.16));
            const startA =
              totalTime * (3.2 + aIdx * 0.55) * act9Dir + aIdx * 1.25;
            const segs = 16;
            for (let s = 0; s < segs; s++) {
              const t0 = s / segs;
              const t1 = (s + 1) / segs;
              const ang0 = startA + t0 * Math.PI * 0.85 * act9Dir;
              const ang1 = startA + t1 * Math.PI * 0.85 * act9Dir;
              const r0 = arBase * (1 - t0 * 0.28);
              const r1 = arBase * (1 - t1 * 0.28);
              const fade = Math.sin(t0 * Math.PI);
              ctx.globalAlpha = act9Vortex * fade * 0.65 * enterFade * exitFade;
              ctx.strokeStyle =
                aIdx % 2 === 0
                  ? "rgba(255, 255, 255, 0.85)"
                  : "rgba(254, 249, 195, 0.75)";
              ctx.lineWidth = 0.8 + fade * 2.2;
              ctx.beginPath();
              ctx.moveTo(vx + Math.cos(ang0) * r0, vy + Math.sin(ang0) * r0);
              ctx.lineTo(vx + Math.cos(ang1) * r1, vy + Math.sin(ang1) * r1);
              ctx.stroke();
            }
          }

          // Partikel angin kecil berputar di sepanjang tepi pusaran
          ctx.globalAlpha = act9Vortex * 0.65 * enterFade * exitFade;
          for (let sp = 0; sp < 8; sp++) {
            const sa = totalTime * 3.8 * act9Dir + (sp / 8) * Math.PI * 2;
            const sr = swirlRadius * (0.72 + (sp % 3) * 0.12);
            const sx = vx + Math.cos(sa) * sr;
            const sy = vy + Math.sin(sa) * sr;
            ctx.fillStyle =
              sp % 2 === 0
                ? "rgba(255, 255, 255, 0.85)"
                : "rgba(254, 240, 138, 0.8)";
            ctx.beginPath();
            ctx.arc(sx, sy, 1.5, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        // Jejak pita angin bercahaya dari sapuan tangan
        if (input.isDown && !isTransitioning) {
          act9Trail.push({ x: input.x, y: input.y, a: 0.85 });
          if (act9Trail.length > 16) act9Trail.shift();
        }
        for (let i = act9Trail.length - 1; i >= 0; i--) {
          act9Trail[i].a -= dt * 2.2;
          if (act9Trail[i].a <= 0) act9Trail.splice(i, 1);
        }
        if (act9Trail.length >= 2) {
          ctx.save();
          ctx.lineCap = "round";
          for (let i = 1; i < act9Trail.length; i++) {
            const p0 = act9Trail[i - 1],
              p1 = act9Trail[i];
            const frac = i / act9Trail.length;
            ctx.strokeStyle = `rgba(224, 242, 254, ${p1.a * 0.35})`;
            ctx.lineWidth = frac * 7.5;
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.stroke();

            ctx.strokeStyle = `rgba(255, 253, 235, ${p1.a * 0.72})`;
            ctx.lineWidth = frac * 2.6;
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.stroke();
          }
          ctx.restore();
        }

        petals.forEach((p) => {
          let drawScale = 1;
          if (!p.gathered) {
            // Aliran angin bebas
            p.x += (p.vx + Math.sin(totalTime * 1.4 + p.sw) * 18) * dt;
            p.y += (p.vy + Math.cos(totalTime * 1.1 + p.sw) * 14) * dt;
            p.vx *= Math.pow(0.6, dt);
            p.vy *= Math.pow(0.6, dt);
            const toCenterX = vx - p.x;
            const toCenterY = vy - p.y;
            const centerDist = Math.max(1, Math.hypot(toCenterX, toCenterY));
            const nx = toCenterX / centerDist;
            const ny = toCenterY / centerDist;
            const inSwirlRadius = centerDist <= act9SwirlR + 75;

            p.rot +=
              (p.rs + (inSwirlRadius ? act9Vortex * act9Dir * 5.8 : 0)) * dt;

            // Efek pusaran untuk bunga/kelopak di dalam radius usapan putaran pemain
            if (act9Vortex > 0.05 && inSwirlRadius && !isTransitioning) {
              const swirlFactor = Math.max(
                0.45,
                1 - (centerDist / Math.max(60, act9SwirlR + 75)) * 0.35,
              );
              const tx = ny * act9Dir;
              const ty = -nx * act9Dir;
              const swirlSpd =
                (180 + act9Tight * 140) * act9Vortex * swirlFactor;
              const inwardPull =
                (260 + act9Tight * 460) * act9Vortex * swirlFactor;
              p.vx += (tx * swirlSpd + nx * inwardPull) * dt;
              p.vy += (ty * swirlSpd + ny * inwardPull) * dt;
            }

            // Dorongan langsung di sekitar kursor/jari untuk menyapu bunga yang masih di luar
            if (input.isDown && !isTransitioning) {
              const dCursor = Math.hypot(p.x - input.x, p.y - input.y);
              if (dCursor < 155) {
                const influence = 1 - dCursor / 155;
                p.vx += (input.vx * 0.45 + nx * 340) * influence * dt;
                p.vy += (input.vy * 0.45 + ny * 340) * influence * dt;
                p.rot += influence * 4.5 * dt;
              }
            }

            // Jaga tetap di area langit yang nyaman dijangkau
            if (p.x < w * 0.05) {
              p.x = w * 0.05;
              p.vx = Math.abs(p.vx) + 14;
            }
            if (p.x > w * 0.95) {
              p.x = w * 0.95;
              p.vx = -Math.abs(p.vx) - 14;
            }
            if (p.y < h * 0.16) {
              p.y = h * 0.16;
              p.vy = Math.abs(p.vy) + 12;
            }
            if (p.y > h * 0.88) {
              p.y = h * 0.88;
              p.vy = -Math.abs(p.vy) - 12;
            }

            // Bunga/kelopak ikut mengecil saat berada dalam radius pusaran menuju tengah
            if (inSwirlRadius && act9Vortex > 0.05) {
              const nearFrac = Math.max(
                0,
                1 - centerDist / Math.max(60, act9SwirlR + 75),
              );
              drawScale = Math.max(
                0.5,
                1 - nearFrac * (0.24 + act9Tight * 0.26),
              );
            }

            // Menyatu ke inti cahaya tengah
            const gatherR = 72 + act9Tight * 16;
            if (Math.hypot(p.x - vx, p.y - vy) < gatherR && !isTransitioning) {
              p.gathered = true;
              SFX.petalGather(gatheredCount);
              p.ang = Math.atan2(p.y - vy, p.x - vx);
              for (let k = 0; k < 5; k++) {
                stardust.push({
                  x: p.x,
                  y: p.y,
                  vx: rand(-35, 35),
                  vy: rand(-35, 35),
                  a: 0.9,
                  s: rand(1.1, 2.2),
                });
              }
            }
          } else {
            const cutCharge =
              act9Cutscene > 0 ? Math.min(1, act9Cutscene / 2.35) : 0;
            const spinSpd =
              p.spd +
              act9Bloom * 1.6 +
              act9Vortex * 3.8 * act9Dir +
              cutCharge * cutCharge * 11.5 * act9Dir;
            p.ang += spinSpd * dt;
            p.rot +=
              (p.spd * 1.1 + act9Vortex * 4.0 + cutCharge * 10.0) * dt;
            const shrink = isTransitioning
              ? Math.max(0.04, 1 - transProg * 0.96)
              : act9Cutscene > 0
                ? Math.max(0.05, 1 - cutCharge * 0.95)
                : 1 - act9Tight * 0.45;
            const rTarget =
              p.orbitR * (1 - act9Bloom * 0.22) * Math.max(0.05, shrink);
            const tx = vx + Math.cos(p.ang) * rTarget;
            const ty = vy + Math.sin(p.ang) * rTarget * 0.72;
            p.x = lerp(p.x, tx, dt * (act9Cutscene > 0 ? 10 : 7));
            p.y = lerp(p.y, ty, dt * (act9Cutscene > 0 ? 10 : 7));
            drawScale = Math.max(
              0.3,
              0.82 - act9Tight * 0.3 - act9Bloom * 0.15 - cutCharge * 0.28,
            );
          }

          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(drawScale, drawScale);
          ctx.globalAlpha =
            p.a *
            enterFade *
            (isTransitioning ? Math.max(0, 1 - transProg * 1.1) : 1);
          ctx.fillStyle = p.c;
          if (p.isFlower) {
            const pr = p.s * 0.75;
            for (let fp = 0; fp < 5; fp++) {
              const fa = (fp / 5) * Math.PI * 2;
              ctx.beginPath();
              ctx.arc(
                Math.cos(fa) * pr * 0.65,
                Math.sin(fa) * pr * 0.65,
                pr * 0.52,
                0,
                Math.PI * 2,
              );
              ctx.fill();
            }
            ctx.fillStyle = "#fef08a";
            ctx.beginPath();
            ctx.arc(0, 0, pr * 0.34, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.moveTo(0, -p.s);
            ctx.bezierCurveTo(p.s, -p.s * 0.4, p.s * 0.8, p.s, 0, p.s);
            ctx.bezierCurveTo(-p.s * 0.8, p.s, -p.s, -p.s * 0.4, 0, -p.s);
            ctx.fill();
          }
          ctx.restore();
        });

        for (let i = stardust.length - 1; i >= 0; i--) {
          const s = stardust[i];
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          s.a -= dt * 1.5;
          if (s.a <= 0) stardust.splice(i, 1);
          else {
            ctx.fillStyle = `rgba(254, 240, 138, ${s.a})`;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.s, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Cutscene Babak 9 -> 10: kelopak berputar kencang ke tengah, energi memuncak, lalu meledak menuju Babak 10
        if (act9Cutscene > 0) {
          const prevCut9 = act9Cutscene;
          act9Cutscene += dt;
          const chargeT = Math.min(1, act9Cutscene / 2.35);
          const nightT = Math.max(0, Math.min(1, (act9Cutscene - 0.4) / 1.8));

          // Inti cahaya berpusar di tengah yang membesar & berpendar menjelang puncak
          const coreR = (24 + chargeT * chargeT * 78) * exitFade;
          const cg = ctx.createRadialGradient(vx, vy, 2, vx, vy, coreR);
          cg.addColorStop(0, `rgba(255, 251, 235, ${(0.35 + chargeT * 0.65) * exitFade})`);
          cg.addColorStop(0.42, `rgba(254, 240, 138, ${(0.22 + chargeT * 0.55) * exitFade})`);
          cg.addColorStop(0.75, `rgba(244, 114, 182, ${(0.12 + chargeT * 0.28) * exitFade})`);
          cg.addColorStop(1, "transparent");
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.arc(vx, vy, coreR, 0, Math.PI * 2);
          ctx.fill();

          if (prevCut9 < 2.32 && act9Cutscene >= 2.32) {
            shockwaves.push({ x: vx, y: vy, r: 16, a: 0.95 });
            for (let k = 0; k < 28; k++) {
              const ang = (k / 28) * Math.PI * 2;
              const spd = rand(80, 210);
              stardust.push({
                x: vx,
                y: vy,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                a: 1,
                s: rand(1.8, 3.4),
              });
            }
          }

          // Transisi halus langit siang -> malam perayaan berbintang menuju Babak 10
          if (nightT > 0) {
            const nightG = ctx.createLinearGradient(0, 0, 0, h);
            nightG.addColorStop(0, `rgba(8, 13, 28, ${nightT * 0.85})`);
            nightG.addColorStop(0.5, `rgba(15, 23, 42, ${nightT * 0.78})`);
            nightG.addColorStop(1, `rgba(28, 38, 64, ${nightT * 0.72})`);
            ctx.fillStyle = nightG;
            ctx.fillRect(0, 0, w, h);

            ctx.save();
            ctx.globalAlpha = nightT * 0.75 * exitFade;
            for (let si = 0; si < 32; si++) {
              const sx = (((si * 7919 + 4123) % 10000) / 10000) * w;
              const sy = (((si * 5381 + 9871) % 10000) / 10000) * (h * 0.65);
              ctx.fillStyle = "rgba(254, 249, 195, 0.85)";
              ctx.beginPath();
              ctx.arc(sx, sy, 0.8 + (si % 3) * 0.4, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }
        }

        if (act9Cutscene > 0) {
          uiStatus.classList.remove("visible");
        } else {
          setStatus(
            `KELOPAK MENYATU: ${Math.min(gatheredCount, targetCount)} / ${targetCount}`,
          );
        }
        if (
          gatheredCount >= targetCount &&
          actTextFinished &&
          actTime > 5 &&
          act9Cutscene === 0 &&
          !isTransitioning
        ) {
          act9Cutscene = 0.01;
          SFX.bouquetCharge(2.35);
        }
        if (act9Cutscene >= 2.55 && !isTransitioning) {
          advanceAct(950);
        }
      }

      function runAct10(dt) {
        if (!act10PopupSounded) {
          act10PopupSounded = true;
          SFX.bouquetPopup();
          SFX.swellPad(0.3);
        }
        const stageFade = getActFade(1.3, 1.35);
        const { bx, by, sc } = getBouquetLayout();

        // Latar malam berbintang lembut dengan pendar champagne hangat
        ctx.save();
        ctx.globalAlpha = stageFade;
        const stageHalo = ctx.createRadialGradient(
          bx,
          by - 12 * sc,
          16,
          bx,
          by,
          Math.max(w, h) * 0.54,
        );
        stageHalo.addColorStop(0, "rgba(254, 243, 199, 0.11)");
        stageHalo.addColorStop(0.45, "rgba(148, 163, 184, 0.05)");
        stageHalo.addColorStop(1, "transparent");
        ctx.fillStyle = stageHalo;
        ctx.fillRect(0, 0, w, h);

        act10BgStars.forEach((st, idx) => {
          const tw =
            0.25 + 0.55 * (0.5 + 0.5 * Math.sin(totalTime * st.spd + st.phase));
          ctx.fillStyle = st.warm
            ? `rgba(254, 243, 199, ${tw})`
            : `rgba(241, 245, 249, ${tw})`;
          ctx.beginPath();
          ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
          ctx.fill();
          if (idx % 7 === 0 && tw > 0.58) {
            const sr = st.r * 2.8;
            ctx.strokeStyle = `rgba(254, 243, 199, ${tw * 0.55})`;
            ctx.lineWidth = 0.7;
            ctx.beginPath();
            ctx.moveTo(st.x - sr, st.y);
            ctx.lineTo(st.x + sr, st.y);
            ctx.moveTo(st.x, st.y - sr);
            ctx.lineTo(st.x, st.y + sr);
            ctx.stroke();
          }
        });

        act10Bokeh.forEach((bk) => {
          bk.x += (bk.vx + Math.sin(totalTime * 0.7 + bk.phase) * 4) * dt;
          bk.y += bk.vy * dt;
          if (bk.y < -bk.r) {
            bk.y = h + bk.r;
            bk.x = rand(0.06, 0.94) * w;
          }
          const pulse = 0.75 + 0.25 * Math.sin(totalTime * 1.4 + bk.phase);
          const bgB = ctx.createRadialGradient(bk.x, bk.y, 0, bk.x, bk.y, bk.r);
          bgB.addColorStop(0, `rgba(${bk.col}, ${bk.a * pulse})`);
          bgB.addColorStop(0.65, `rgba(${bk.col}, ${bk.a * 0.45 * pulse})`);
          bgB.addColorStop(1, "transparent");
          ctx.fillStyle = bgB;
          ctx.beginPath();
          ctx.arc(bk.x, bk.y, bk.r, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.restore();

        act10PopupProg = Math.min(1, act10PopupProg + dt * 1.25);
        const popEase = (x) => {
          const c1 = 1.70158;
          const c3 = c1 + 1;
          return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
        };
        const popScale = Math.max(0, popEase(act10PopupProg));
        const popAlpha = Math.min(1, act10PopupProg * 2.2);

        if (act10PopupProg < 1) {
          const burstR = (60 + act10PopupProg * 180) * sc;
          const bg = ctx.createRadialGradient(bx, by, 4, bx, by, burstR);
          bg.addColorStop(
            0,
            `rgba(254, 249, 195, ${(1 - act10PopupProg) * 0.72})`,
          );
          bg.addColorStop(
            0.5,
            `rgba(251, 207, 232, ${(1 - act10PopupProg) * 0.35})`,
          );
          bg.addColorStop(1, "transparent");
          ctx.fillStyle = bg;
          ctx.beginPath();
          ctx.arc(bx, by, burstR, 0, Math.PI * 2);
          ctx.fill();
        }

        drawBouquet(ctx, bx, by, sc * popScale, popAlpha);

        // Watermark penyemangat sullkaen.png muncul sedikit lebih lambat dari bunga
        if (actTime >= 1.55) {
          act10CheerProg = Math.min(1, act10CheerProg + dt * 1.45);
          const minDim10 = Math.min(w, h);
          const cw =
            minDim10 < 560
              ? Math.min(w * 0.13, h * 0.16, 86)
              : Math.min(w * 0.16, h * 0.18, 126);
          const sAspect =
            sullkaenImg.complete && sullkaenImg.naturalWidth > 0
              ? sullkaenImg.naturalWidth / sullkaenImg.naturalHeight
              : 521 / 479;
          const ch = cw / sAspect;
          const padEdge =
            minDim10 < 560 ? Math.max(10, minDim10 * 0.024) : minDim10 * 0.036;
          const clearX = padEdge + Math.max(24, minDim10 * 0.055);
          const clearY = padEdge + Math.max(28, minDim10 * 0.068);
          const baseWx = w - clearX - cw * 0.5;
          const baseWy = h - clearY - ch * 0.5;

          if (act10CheerProg > 0.08 && !act10CheerBurst) {
            act10CheerBurst = true;
            for (let k = 0; k < 14; k++) {
              const ang = (k / 14) * Math.PI * 2 + rand(-0.2, 0.2);
              const spd = rand(36, 95);
              stardust.push({
                x: baseWx,
                y: baseWy,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd - 12,
                a: 0.95,
                s: rand(1.3, 2.5),
              });
            }
          }

          const cEase = Math.max(0, popEase(act10CheerProg));
          const cAlpha = Math.min(1, act10CheerProg * 1.8);
          const floatX = Math.cos(totalTime * 1.45) * 2.5;
          const floatY = Math.sin(totalTime * 2.2) * 5.5 + (1 - cEase) * 20;
          const floatRot = Math.sin(totalTime * 2.5) * 0.045;
          const breathSc = 1 + Math.sin(totalTime * 2.8) * 0.024;
          const wx = baseWx + floatX;
          const wy = baseWy + floatY;

          // Efek cahaya & cincin lembut saat muncul
          if (act10CheerProg < 1) {
            const ringR = (18 + act10CheerProg * 58) * (cw / 110);
            ctx.save();
            ctx.strokeStyle = `rgba(254, 240, 138, ${(1 - act10CheerProg) * 0.65})`;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(wx, wy, ringR, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          // Halo watermark lembut + bintang kecil mengorbit saat floating
          ctx.save();
          ctx.translate(wx, wy);
          const haloR = cw * 0.85;
          const hg = ctx.createRadialGradient(0, 0, 4, 0, 0, haloR);
          hg.addColorStop(0, `rgba(254, 243, 199, ${0.22 * cAlpha})`);
          hg.addColorStop(0.55, `rgba(251, 207, 232, ${0.1 * cAlpha})`);
          hg.addColorStop(1, "transparent");
          ctx.fillStyle = hg;
          ctx.beginPath();
          ctx.arc(0, 0, haloR, 0, Math.PI * 2);
          ctx.fill();

          for (let s = 0; s < 3; s++) {
            const oa = totalTime * 1.3 + (s * Math.PI * 2) / 3;
            const ox = Math.cos(oa) * (cw * 0.56);
            const oy = Math.sin(oa) * (ch * 0.48) - 4;
            const sr = 3.2 + Math.sin(totalTime * 5 + s) * 1.1;
            ctx.fillStyle = `rgba(254, 240, 138, ${0.58 * cAlpha})`;
            ctx.beginPath();
            ctx.moveTo(ox, oy - sr);
            ctx.quadraticCurveTo(ox + 1, oy - 1, ox + sr, oy);
            ctx.quadraticCurveTo(ox + 1, oy + 1, ox, oy + sr);
            ctx.quadraticCurveTo(ox - 1, oy + 1, ox - sr, oy);
            ctx.quadraticCurveTo(ox - 1, oy - 1, ox, oy - sr);
            ctx.fill();
          }

          ctx.rotate(floatRot);
          ctx.scale(cEase * breathSc, cEase * breathSc);
          ctx.globalAlpha = 0.78 * cAlpha;
          if (sullkaenImg.complete && sullkaenImg.naturalWidth > 0) {
            ctx.shadowColor = "rgba(254, 240, 138, 0.25)";
            ctx.shadowBlur = 14;
            ctx.drawImage(sullkaenImg, -cw / 2, -ch / 2, cw, ch);
          }

          ctx.shadowColor = "transparent";
          ctx.globalAlpha = 0.58 * cAlpha;
          ctx.fillStyle = "#fef3c7";
          ctx.font = "italic 11px 'Playfair Display', Georgia, serif";
          ctx.textAlign = "center";
          ctx.fillText("— sullkaen", 0, ch / 2 + 12);
          ctx.restore();
        }

        for (let i = petals.length - 1; i >= 0; i--) {
          const p = petals[i];
          p.vy += 45 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vx *= Math.pow(0.45, dt);
          p.rot += p.rs * 2 * dt;
          p.a -= dt * 0.55;
          p.draw(ctx);
          if (p.a <= 0) petals.splice(i, 1);
        }
        for (let i = stardust.length - 1; i >= 0; i--) {
          const s = stardust[i];
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          s.a -= dt * 0.95;
          if (s.a <= 0) stardust.splice(i, 1);
          else {
            ctx.fillStyle = `rgba(254, 240, 138, ${s.a})`;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.s, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        if (input.swipeUp || input.taps.length > 0) {
          input.taps.forEach((c) => {
            togas.push(new Toga(c.x, c.y));
            SFX.togaThrow();
          });
          if (input.swipeUp) {
            const hSc = Math.max(0.58, Math.min(1, h / 720));
            const tvx =
              Math.max(-360, Math.min(360, input.swipeUpVx * 0.48)) * hSc;
            const tvy =
              Math.max(-1080, Math.min(-620, input.swipeUpVy * 0.68 || -780)) *
              Math.sqrt(hSc);
            togas.push(
              new Toga(
                input.swipeUpX || cx,
                Math.min(h * 0.85, input.swipeUpY || h * 0.8),
                tvx,
                tvy,
              ),
            );
            SFX.togaThrow();
            input.swipeUp = false;
          }
        }

        for (let i = togas.length - 1; i >= 0; i--) {
          let t = togas[i];
          t.vy += 800 * dt;
          t.x += t.vx * dt;
          t.y += t.vy * dt;
          t.rot += t.rs * dt;
          t.draw(ctx);
          if (t.vy > 0 && t.vy < 25) {
            const cls = ["#fef08a", "#fbcfe8", "#bae6fd", "#ffffff"];
            const c = cls[Math.floor(rand(0, 4))];
            const burstY = Math.max(Math.min(h * 0.2, 72), t.y);
            for (let k = 0; k < 40; k++)
              fireworks.push(new Firework(t.x, burstY, c));
            SFX.fireworkPop();
            togas.splice(i, 1);
          } else if (t.y > h + 150) togas.splice(i, 1);
        }
        for (let i = fireworks.length - 1; i >= 0; i--) {
          let f = fireworks[i];
          f.vy += 50 * dt;
          f.x += f.vx * dt;
          f.y += f.vy * dt;
          f.a -= dt * 0.8;
          f.draw(ctx);
          if (f.a <= 0) fireworks.splice(i, 1);
        }

        // Bingkai Chamfered Champagne-Gold & Rangkaian Bunga Sudut
        act10FrameProg = Math.min(4.6, act10FrameProg + dt * 0.45);
        const frameMin = Math.min(w, h);
        const pad =
          frameMin < 560 ? Math.max(10, frameMin * 0.024) : frameMin * 0.036;
        const cornerCut = Math.min(22, frameMin * 0.035);
        const getFramePoint = (u) => {
          const x0 = pad,
            y0 = pad,
            x1 = w - pad,
            y1 = h - pad;
          if (u <= 1) return { x: lerp(x0, x1, u), y: y0, nx: 0, ny: 1 };
          if (u <= 2) return { x: x1, y: lerp(y0, y1, u - 1), nx: -1, ny: 0 };
          if (u <= 3) return { x: lerp(x1, x0, u - 2), y: y1, nx: 0, ny: -1 };
          return { x: x0, y: lerp(y1, y0, Math.min(1, u - 3)), nx: 1, ny: 0 };
        };
        const getWavyVinePoint = (u, amp, phase = 0) => {
          const pt = getFramePoint(u);
          const edgeU = u % 1;
          const taper = Math.sin(edgeU * Math.PI);
          const off = Math.sin(u * Math.PI * 8 + phase) * amp * taper;
          return { x: pt.x + pt.nx * off, y: pt.y + pt.ny * off };
        };

        const vineEnd = Math.min(4, act10FrameProg);
        ctx.save();

        // Garis bingkai arsitektural gradasi champagne-emas bersudut chamfered
        const frameGrad = ctx.createLinearGradient(pad, pad, w - pad, h - pad);
        frameGrad.addColorStop(0, "rgba(254, 243, 199, 0.56)");
        frameGrad.addColorStop(0.5, "rgba(253, 230, 138, 0.42)");
        frameGrad.addColorStop(1, "rgba(255, 228, 230, 0.5)");

        const drawChamferedBorder = (inset, cut, progRatio) => {
          const x0 = pad + inset,
            y0 = pad + inset,
            x1 = w - pad - inset,
            y1 = h - pad - inset;
          const pts = [
            { x: x0 + cut, y: y0 },
            { x: x1 - cut, y: y0 },
            { x: x1, y: y0 + cut },
            { x: x1, y: y1 - cut },
            { x: x1 - cut, y: y1 },
            { x: x0 + cut, y: y1 },
            { x: x0, y: y1 - cut },
            { x: x0, y: y0 + cut },
            { x: x0 + cut, y: y0 },
          ];
          let totalLen = 0;
          const segLens = [];
          for (let i = 0; i < pts.length - 1; i++) {
            const d = Math.hypot(
              pts[i + 1].x - pts[i].x,
              pts[i + 1].y - pts[i].y,
            );
            segLens.push(d);
            totalLen += d;
          }
          let rem = totalLen * Math.max(0, Math.min(1, progRatio));
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 0; i < segLens.length; i++) {
            if (rem <= 0) break;
            if (rem >= segLens[i]) {
              ctx.lineTo(pts[i + 1].x, pts[i + 1].y);
              rem -= segLens[i];
            } else {
              const t = rem / segLens[i];
              ctx.lineTo(
                lerp(pts[i].x, pts[i + 1].x, t),
                lerp(pts[i].y, pts[i + 1].y, t),
              );
              rem = 0;
            }
          }
          ctx.stroke();
        };

        ctx.strokeStyle = frameGrad;
        ctx.lineWidth = 1.3;
        drawChamferedBorder(-5, cornerCut, vineEnd / 4);
        ctx.strokeStyle = "rgba(254, 240, 138, 0.22)";
        ctx.lineWidth = 0.85;
        drawChamferedBorder(7, Math.max(6, cornerCut - 6), vineEnd / 4);

        // Sulur botani halus yang merambat di tepi bingkai
        const drawVineStrand = (amp, phase, col, lw) => {
          const segs = Math.max(2, Math.floor(vineEnd * 44));
          ctx.strokeStyle = col;
          ctx.lineWidth = lw;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.beginPath();
          for (let i = 0; i <= segs; i++) {
            const u = (i / segs) * vineEnd;
            const vp = getWavyVinePoint(u, amp, phase);
            if (i === 0) ctx.moveTo(vp.x, vp.y);
            else ctx.lineTo(vp.x, vp.y);
          }
          ctx.stroke();
        };
        ctx.shadowColor = "rgba(110, 231, 183, 0.22)";
        ctx.shadowBlur = 7;
        drawVineStrand(3.8, 0, "rgba(52, 211, 153, 0.44)", 1.9);
        drawVineStrand(-3.2, 1.5, "rgba(167, 243, 208, 0.34)", 1.1);
        ctx.shadowBlur = 0;

        // Filigree lengkung emas + bintang 4-sudut di keempat pojok
        const cornerDefs = [
          { sx: 1, sy: 1 },
          { sx: -1, sy: 1 },
          { sx: -1, sy: -1 },
          { sx: 1, sy: -1 },
        ];
        for (let c = 0; c < 4; c++) {
          if (vineEnd < c) continue;
          const cFade = Math.min(1, (act10FrameProg - c) * 2.4);
          const cp = getFramePoint(c);
          const { sx, sy } = cornerDefs[c];
          ctx.save();
          ctx.translate(cp.x, cp.y);
          ctx.globalAlpha = cFade;
          ctx.strokeStyle = "rgba(254, 240, 138, 0.48)";
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(sx * 12, sy * 22);
          ctx.quadraticCurveTo(sx * 24, sy * 24, sx * 22, sy * 12);
          ctx.stroke();

          ctx.fillStyle = "rgba(254, 243, 199, 0.82)";
          const sr = 6.5;
          ctx.beginPath();
          ctx.moveTo(0, -sr);
          ctx.quadraticCurveTo(1.4, -1.4, sr, 0);
          ctx.quadraticCurveTo(1.4, 1.4, 0, sr);
          ctx.quadraticCurveTo(-1.4, 1.4, -sr, 0);
          ctx.quadraticCurveTo(-1.4, -1.4, 0, -sr);
          ctx.fill();
          ctx.restore();
        }

        // Mutiara & embun emas halus di sepanjang sulur
        for (let b = 0; b < 40; b++) {
          const bu = (b + 0.5) / 10;
          if (act10FrameProg < bu) continue;
          const bf = Math.min(1, (act10FrameProg - bu) * 3);
          const bp = getWavyVinePoint(bu, 3.8, b % 2 === 0 ? 0 : 1.5);
          ctx.fillStyle =
            b % 3 === 0
              ? `rgba(254, 240, 138, ${0.72 * bf})`
              : `rgba(255, 255, 255, ${0.58 * bf})`;
          ctx.beginPath();
          ctx.arc(
            bp.x,
            bp.y,
            b % 3 === 0 ? 1.9 * bf : 1.4 * bf,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
        ctx.restore();

        const drawDetailedRose = (rx, ry, r, outerCol, midCol, innerCol) => {
          ctx.save();
          ctx.translate(rx, ry);
          ctx.fillStyle = outerCol;
          for (let p = 0; p < 7; p++) {
            const a = (p / 7) * Math.PI * 2;
            ctx.save();
            ctx.rotate(a);
            ctx.beginPath();
            ctx.moveTo(0, -r * 0.1);
            ctx.bezierCurveTo(
              -r * 0.62,
              -r * 0.45,
              -r * 0.52,
              -r * 1.05,
              0,
              -r * 0.98,
            );
            ctx.bezierCurveTo(
              r * 0.52,
              -r * 1.05,
              r * 0.62,
              -r * 0.45,
              0,
              -r * 0.1,
            );
            ctx.fill();
            ctx.restore();
          }
          ctx.fillStyle = midCol;
          for (let p = 0; p < 5; p++) {
            const a = (p / 5) * Math.PI * 2 + 0.35;
            ctx.save();
            ctx.rotate(a);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.bezierCurveTo(
              -r * 0.44,
              -r * 0.25,
              -r * 0.36,
              -r * 0.72,
              0,
              -r * 0.68,
            );
            ctx.bezierCurveTo(r * 0.36, -r * 0.72, r * 0.44, -r * 0.25, 0, 0);
            ctx.fill();
            ctx.restore();
          }
          ctx.fillStyle = midCol;
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.36, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = innerCol;
          ctx.lineWidth = Math.max(1.1, r * 0.11);
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.46, 0.2, Math.PI * 1.45);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.24, Math.PI * 0.8, Math.PI * 2.35);
          ctx.stroke();
          ctx.fillStyle = "rgba(254, 240, 138, 0.92)";
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.13, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };

        const drawFrameLeaf = (lx, ly, ang, len, wid, col = "#34d399") => {
          ctx.save();
          ctx.translate(lx, ly);
          ctx.rotate(ang);
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.bezierCurveTo(len * 0.35, -wid, len * 0.8, -wid * 0.6, len, 0);
          ctx.bezierCurveTo(len * 0.8, wid * 0.6, len * 0.35, wid, 0, 0);
          ctx.fill();
          ctx.strokeStyle = "rgba(6, 95, 70, 0.5)";
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.moveTo(len * 0.12, 0);
          ctx.lineTo(len * 0.86, 0);
          ctx.stroke();
          ctx.restore();
        };

        act10FrameNodes.forEach((node) => {
          if (act10FrameProg < node.u) return;
          const raw = Math.min(1, (act10FrameProg - node.u) * 2.4);
          const easeOutBack = (x) => {
            const c1 = 1.70158;
            const c3 = c1 + 1;
            return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
          };
          node.bloom = Math.max(0, easeOutBack(raw));
          const pt = getFramePoint(node.u);

          const frameRoseSc = frameMin < 560 ? 0.72 : 1;
          ctx.save();
          ctx.translate(pt.x, pt.y);
          ctx.rotate(node.rot);
          ctx.scale(node.bloom * frameRoseSc, node.bloom * frameRoseSc);

          drawFrameLeaf(
            node.r * 0.25,
            node.r * 0.08,
            0.35 + node.leafAng,
            node.r * 1.48,
            node.r * 0.44,
            "#34d399",
          );
          drawFrameLeaf(
            -node.r * 0.25,
            node.r * 0.08,
            Math.PI - 0.35 + node.leafAng,
            node.r * 1.48,
            node.r * 0.44,
            "#6ee7b7",
          );
          if (node.isCorner) {
            drawFrameLeaf(
              0,
              node.r * 0.18,
              Math.PI * 0.5 + node.leafAng,
              node.r * 1.38,
              node.r * 0.42,
              "#10b981",
            );
            drawFrameLeaf(
              0,
              -node.r * 0.18,
              -Math.PI * 0.5 + node.leafAng,
              node.r * 1.25,
              node.r * 0.38,
              "#6ee7b7",
            );
          }

          drawDetailedRose(0, 0, node.r, node.pal[0], node.pal[1], node.pal[2]);
          if (node.isCorner) {
            drawDetailedRose(
              node.r * 0.88,
              node.r * 0.44,
              node.r * 0.64,
              "#fffcf2",
              "#f5ebe0",
              "#c9ada7",
            );
            drawDetailedRose(
              -node.r * 0.84,
              node.r * 0.46,
              node.r * 0.6,
              "#ffe4e6",
              "#fda4af",
              "#be123c",
            );
            ctx.fillStyle = "rgba(255, 251, 235, 0.92)";
            [
              [1.35, -0.22, 2.8],
              [1.52, 0.05, 2.1],
              [-1.3, -0.28, 2.6],
              [-1.48, 0.02, 2.0],
              [0.18, -1.25, 2.4],
            ].forEach(([ox, oy, br]) => {
              ctx.beginPath();
              ctx.arc(node.r * ox, node.r * oy, br, 0, Math.PI * 2);
              ctx.fill();
            });
          } else if (node.isMid) {
            ctx.fillStyle = "rgba(254, 240, 138, 0.82)";
            ctx.beginPath();
            ctx.arc(node.r * 1.15, 0, 2.2, 0, Math.PI * 2);
            ctx.arc(-node.r * 1.15, 0, 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        });

        if (act10FrameProg < 4) {
          const tip = getFramePoint(act10FrameProg);
          const tg = ctx.createRadialGradient(
            tip.x,
            tip.y,
            1,
            tip.x,
            tip.y,
            22,
          );
          tg.addColorStop(0, "rgba(254, 240, 138, 0.95)");
          tg.addColorStop(1, "transparent");
          ctx.fillStyle = tg;
          ctx.beginPath();
          ctx.arc(tip.x, tip.y, 22, 0, Math.PI * 2);
          ctx.fill();
        }

        if (
          act10FrameProg >= 4.45 &&
          actTextFinished &&
          !act10PhotoCaptured &&
          !requestPhotoCapture
        ) {
          requestPhotoCapture = true;
        }

        // Efek Shutter Flash Kamera
        if (act10FlashAlpha > 0) {
          ctx.fillStyle = `rgba(255, 255, 255, ${act10FlashAlpha})`;
          ctx.fillRect(0, 0, w, h);
          act10FlashAlpha -= dt * 1.5;
        }

        // Popup Foto Polaroid
        if (act10PhotoCaptured && !act10PhotoClosed) {
          act10PhotoDisplayProg = Math.min(1, act10PhotoDisplayProg + dt * 1.2);
          const ease = 1 - Math.pow(1 - act10PhotoDisplayProg, 3); // Cubic ease out
          const maxPh = Math.max(120, h - 150);
          const pw = Math.min(w * 0.78, 450, maxPh * (w / Math.max(1, h)));
          const ph = pw * (h / Math.max(1, w));
          const pyCenter = cy + (1 - ease) * 100;
          const rot = -0.03;

          ctx.save();
          ctx.translate(cx, pyCenter);
          ctx.scale(ease, ease);
          ctx.rotate(rot);
          ctx.shadowColor = "rgba(0,0,0,0.6)";
          ctx.shadowBlur = 30;
          ctx.shadowOffsetY = 15;
          ctx.fillStyle = "#fffdf8";
          ctx.fillRect(-pw / 2 - 16, -ph / 2 - 16, pw + 32, ph + 64); // Frame Polaroid

          ctx.shadowColor = "transparent";
          if (act10PhotoCanvas)
            ctx.drawImage(act10PhotoCanvas, -pw / 2, -ph / 2, pw, ph);

          ctx.strokeStyle = "rgba(217, 179, 108, 0.55)";
          ctx.lineWidth = 1;
          ctx.strokeRect(-pw / 2 - 2, -ph / 2 - 2, pw + 4, ph + 4);

          ctx.fillStyle = "#333";
          ctx.font = "italic 18px 'Playfair Display'";
          ctx.textAlign = "center";
          ctx.fillText("✦  Momen yang diabadikan  ✦", 0, ph / 2 + 29);
          ctx.restore();

          if (act10PhotoDisplayProg > 0.35) {
            const rx = pw / 2 + 14;
            const ry = -ph / 2 - 14;
            const bxBtn = cx + (rx * Math.cos(rot) - ry * Math.sin(rot)) * ease;
            const byBtn =
              pyCenter + (rx * Math.sin(rot) + ry * Math.cos(rot)) * ease;
            closePhotoBtn.style.left = `${bxBtn}px`;
            closePhotoBtn.style.top = `${byBtn}px`;
            closePhotoBtn.style.transform = `translate(-50%, -50%) scale(${ease})`;
            closePhotoBtn.classList.add("visible");
          }
          uiNarrative.style.opacity = "0";
          uiChapter.style.opacity = "0";
        } else {
          closePhotoBtn.classList.remove("visible");
          savePhotoBtn.classList.remove("visible");
          if (act10PhotoClosed) {
            uiNarrative.style.opacity = "";
            uiChapter.style.opacity = "";
            uiChapter.style.opacity = "";
          }
        }

        uiStatus.textContent = `RAYAKAN TANPA BATAS`;
        if (!uiStatus.classList.contains("visible"))
          uiStatus.classList.add("visible");
        if (
          act10PhotoCaptured &&
          !act10PhotoClosed &&
          act10PhotoDisplayProg >= 0.92
        ) {
          savePhotoBtn.classList.add("visible");
        }
      }

      /** =========================================================================
       * MAIN LOOP
       * ========================================================================= */
      let lastTime = performance.now();
      function animate(now) {
        if (isPortraitLocked || document.hidden) {
          lastTime = now;
          requestAnimationFrame(animate);
          return;
        }
        const dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;
        totalTime += dt;
        actTime += dt;

        updateNarrative(dt);
        if (isTransitioning)
          transProg = Math.min(
            1,
            transProg + dt / Math.max(0.4, transDuration),
          );

        const skySpeed = dt * 1.15;
        const nextSky =
          isTransitioning && act < 10
            ? {
                t: lerpColor(
                  SKY[act].t,
                  SKY[act + 1].t,
                  Math.min(1, transProg),
                ),
                m: lerpColor(
                  SKY[act].m,
                  SKY[act + 1].m,
                  Math.min(1, transProg),
                ),
                b: lerpColor(
                  SKY[act].b,
                  SKY[act + 1].b,
                  Math.min(1, transProg),
                ),
              }
            : SKY[act];
        curSkyTop = lerpColor(curSkyTop, nextSky.t, skySpeed);
        curSkyMid = lerpColor(curSkyMid, nextSky.m, skySpeed);
        curSkyBot = lerpColor(curSkyBot, nextSky.b, skySpeed);

        const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
        bgGrad.addColorStop(
          0,
          `rgb(${Math.round(curSkyTop.r)},${Math.round(curSkyTop.g)},${Math.round(curSkyTop.b)})`,
        );
        bgGrad.addColorStop(
          0.55,
          `rgb(${Math.round(curSkyMid.r)},${Math.round(curSkyMid.g)},${Math.round(curSkyMid.b)})`,
        );
        bgGrad.addColorStop(
          1,
          `rgb(${Math.round(curSkyBot.r)},${Math.round(curSkyBot.g)},${Math.round(curSkyBot.b)})`,
        );
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, w, h);

        if (act === 1) runAct1(dt);
        if (act === 2) runAct2(dt);
        if (act === 3) runAct3(dt);
        if (act === 4) runAct4(dt);
        if (act === 5) runAct5(dt);
        if (act === 6) runAct6(dt);
        if (act === 7) runAct7(dt);
        if (act === 8) runAct8(dt);
        if (act === 9) runAct9(dt);
        if (act === 10) runAct10(dt);
        SFX.updateAmbient(dt, act);

        input.clicks.length = 0;
        input.taps.length = 0;
        input.vortexForce = 0;
        input.justReleased = false;

        // Trigger jepretan kamera tepat setelah render di-frame tersebut selesai
        if (typeof requestPhotoCapture !== "undefined" && requestPhotoCapture) {
          if (!act10PhotoCanvas)
            act10PhotoCanvas = document.createElement("canvas");
          act10PhotoCanvas.width = canvas.width;
          act10PhotoCanvas.height = canvas.height;
          const pctx = act10PhotoCanvas.getContext("2d");
          pctx.drawImage(
            canvas,
            0,
            0,
            act10PhotoCanvas.width,
            act10PhotoCanvas.height,
          );
          // Sertakan teks penutup ke dalam foto kenangan
          const closingText = (DATA[10] && DATA[10].s && DATA[10].s[1]) || "";
          if (closingText) {
            pctx.save();
            pctx.scale(dpr, dpr);
            const pad = Math.min(w, h) * 0.036;
            const maxTextW = Math.min(w * 0.74, 980);
            const fontSize = Math.max(
              13,
              Math.min(34, Math.min(w * 0.02, h * 0.034)),
            );
            pctx.font = `400 ${fontSize}px "Playfair Display", Georgia, serif`;
            pctx.textAlign = "center";
            pctx.textBaseline = "top";
            pctx.fillStyle = "rgba(255, 255, 255, 0.96)";
            pctx.shadowColor = "rgba(2, 6, 23, 0.92)";
            pctx.shadowBlur = 14;
            pctx.shadowOffsetY = 2;
            const words = closingText.split(/\s+/);
            const lines = [];
            let curLine = "";
            words.forEach((word) => {
              const test = curLine ? `${curLine} ${word}` : word;
              if (pctx.measureText(test).width > maxTextW && curLine) {
                lines.push(curLine);
                curLine = word;
              } else {
                curLine = test;
              }
            });
            if (curLine) lines.push(curLine);
            const lineH = fontSize * 1.45;
            const startY = Math.max(pad + 26, h * 0.11);
            lines.forEach((ln, idx) => {
              pctx.fillText(ln, cx, startY + idx * lineH);
            });
            pctx.restore();
          }
          act10PhotoCaptured = true;
          act10PhotoClosed = false;
          requestPhotoCapture = false;
          act10FlashAlpha = 1; // Picu flash putih setelah foto direkam
          SFX.cameraShutter();
        }

        requestAnimationFrame(animate);
      }

      const PROGRESS_STORAGE_KEY = "fella_grad_max_act_v1";

      function loadUnlockedAct() {
        try {
          const raw = Number(localStorage.getItem(PROGRESS_STORAGE_KEY));
          if (Number.isFinite(raw) && raw >= 1) {
            return Math.max(1, Math.min(10, Math.floor(raw)));
          }
        } catch (_) {}
        return 1;
      }

      function saveUnlockedAct(val) {
        try {
          const clamped = Math.max(1, Math.min(10, Math.floor(val)));
          localStorage.setItem(PROGRESS_STORAGE_KEY, String(clamped));
        } catch (_) {}
      }

      const reviewBar = document.getElementById("review-bar");
      const reviewBtns = document.getElementById("review-btns");
      const reviewToggle = document.getElementById("review-toggle");

      function updateReviewButtons() {
        document.querySelectorAll("[data-act]").forEach((btn) => {
          const btnAct = Number(btn.dataset.act);
          const isLocked = btnAct > maxUnlockedAct;
          btn.classList.toggle("active", btnAct === act);
          btn.classList.toggle("locked", isLocked);
          btn.disabled = isLocked;
          btn.textContent = String(btnAct);
          btn.title = isLocked
            ? `Babak ${btnAct} terkunci — selesaikan babak sebelumnya`
            : `Babak ${btnAct} (Checkpoint terbuka)`;
        });
      }

      function jumpToAct(targetAct, force = false) {
        SFX.init();
        const n = Math.max(1, Math.min(10, Number(targetAct) || 1));
        if (!force && n > maxUnlockedAct) return;
        clearTimeout(narrativeTimer);
        clearTimeout(chapterTimer);
        clearTimeout(transitionTimer);

        act = n;
        actTime = 0;
        isTransitioning = false;
        transProg = 0;

        mistLayers = [];
        raindrops = [];
        ripples = [];
        splashes = [];
        crumpledPapers = [];
        goldenMotes = [];
        fireflies = [];
        starNodes = [];
        stardust = [];
        clouds = [];
        speedLines = [];
        orbs = [];
        shockwaves = [];
        grassNodes = [];
        lanterns = [];
        embers = [];
        petals = [];
        togas = [];
        fireworks = [];

        act1Shelter = 0;
        act1ActivePaper = null;
        act1PrevX = 0;
        act1PrevY = 0;
        act1WasDown = false;
        act1SwipeTrail = [];
        rainOpacity = 1.0;
        act2Clicks = 0;
        act2ActivePaper = null;
        act2HoldConsumed = false;
        act2WasDown = false;
        act2LanternGlow = 0;
        act3Stage = 0;
        act3Cur = 0;
        act3Lines = [];
        act3Completed = [];
        act3BgStars = [];
        act3HoldTimer = 0;
        act3Done = false;
        act3Dragging = false;
        act3WasDown = false;
        act4Thrust = 0;
        act4Alt = 0;
        act4PlaneX = cx;
        act4Hazards = [];
        act4Boosts = [];
        act4HitTimer = 0;
        act4Cond = 100;
        act4Stalled = false;
        act4RepairPulse = 0;
        act4Scraps = [];
        act5Caught = 0;
        act5Cutscene = 0;
        act6Rub = 0;
        act6Landed = false;
        act6BrushPrev = null;
        act6Cells = [];
        act6Animals = [];
        act7Rub = 0;
        act7BrushPrev = null;
        act7Samples = [];
        act7BloomSounded = false;
        bqScale = 0;
        bqAlpha = 0;
        act8Count = 0;
        act8Held = null;
        act9Vortex = 0;
        act9Dir = 1;
        windStreams = [];
        act9Trail = [];
        act9Bloom = 0;
        act10FrameProg = 0;
        act10PopupProg = 0;
        act10PopupSounded = false;
        act10CheerProg = 0;
        act10CheerBurst = false;
        act10FlashAlpha = 0;
        act10PhotoCaptured = false;
        act10PhotoClosed = false;
        act10PhotoDisplayProg = 0;
        act10FrameNodes = [];
        act10BgStars = [];
        act10Bokeh = [];
        requestPhotoCapture = false;

        airplane.vx = 0;
        airplane.vy = 0;
        airplane.bank = 0;
        airplane.pitch = 0;
        airplane.scale = 0;
        airplane.a = 0;
        airplane.trailL = [];
        airplane.trailR = [];

        input.isDown = false;
        input.justReleased = false;
        input.swipeUp = false;
        input.distTraveled = 0;
        input.vortexForce = 0;
        input.hasInteracted = false;
        input.auraRadius = 0;
        input.clicks.length = 0;
        input.taps.length = 0;

        savePhotoBtn.classList.remove("visible");
        closePhotoBtn.classList.remove("visible");
        uiStatus.textContent = "";
        uiStatus.classList.remove("visible");

        curSkyTop = { ...SKY[act].t };
        curSkyMid = { ...SKY[act].m };
        curSkyBot = { ...SKY[act].b };

        setupAct(act);
        startNarrative();
        updateReviewButtons();
      }

      for (let i = 1; i <= 10; i++) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "review-btn";
        btn.dataset.act = String(i);
        btn.textContent = String(i);
        btn.title = `Babak ${i}`;
        btn.addEventListener("click", () => jumpToAct(i));
        reviewBtns.appendChild(btn);
      }

      closePhotoBtn.addEventListener("click", () => {
        act10PhotoClosed = true;
        closePhotoBtn.classList.remove("visible");
        savePhotoBtn.classList.remove("visible");
        uiNarrative.style.opacity = "";
        uiChapter.style.opacity = "";
      });

      reviewToggle.addEventListener("click", () => {
        const collapsed = reviewBar.classList.toggle("collapsed");
        reviewToggle.textContent = collapsed ? "Review Babak" : "Sembunyikan";
      });

      window.addEventListener("keydown", (e) => {
        SFX.init();
        if (e.key >= "1" && e.key <= "9") jumpToAct(Number(e.key));
        else if (e.key === "0") jumpToAct(10);
        else if (e.key === "h" || e.key === "H") reviewToggle.click();
      });

      savePhotoBtn.addEventListener("click", () => {
        if (!act10PhotoCanvas) return;
        const pw = Math.min(w * 0.8, 450);
        const ph = pw * (h / w);
        const scaleOut = 2;
        const outW = Math.round((pw + 36) * scaleOut);
        const outH = Math.round((ph + 80) * scaleOut);
        const outCanvas = document.createElement("canvas");
        outCanvas.width = outW;
        outCanvas.height = outH;
        const octx = outCanvas.getContext("2d");
        octx.scale(scaleOut, scaleOut);
        octx.fillStyle = "#fffdf8";
        octx.fillRect(0, 0, pw + 36, ph + 80);
        octx.drawImage(act10PhotoCanvas, 18, 18, pw, ph);
        octx.strokeStyle = "rgba(217, 179, 108, 0.55)";
        octx.lineWidth = 1;
        octx.strokeRect(16, 16, pw + 4, ph + 4);
        octx.fillStyle = "#333333";
        octx.font = "italic 18px 'Playfair Display', Georgia, serif";
        octx.textAlign = "center";
        octx.fillText("✦  Momen yang diabadikan  ✦", (pw + 36) / 2, ph + 54);
        const link = document.createElement("a");
        link.download = "momen-kelulusan.png";
        link.href = outCanvas.toDataURL("image/png");
        link.click();
      });

      resize();
      maxUnlockedAct = loadUnlockedAct();
      const params = new URLSearchParams(window.location.search);
      const reqAct =
        Number(params.get("babak")) ||
        Number(window.location.hash.replace("#", "")) ||
        1;
      const startAct = Math.max(1, Math.min(maxUnlockedAct, reqAct));

      (function bootWithPreloader() {
        const loaderEl = document.getElementById("app-loader");
        const barEl = document.getElementById("loader-bar");
        const statusEl = document.getElementById("loader-status");
        const startBtn = document.getElementById("loader-start-btn");

        if (!loaderEl) {
          jumpToAct(startAct, true);
          requestAnimationFrame(animate);
          return;
        }

        const waitImg = (img) =>
          new Promise((resolve) => {
            if (!img || (img.complete && img.naturalWidth > 0)) return resolve();
            img.addEventListener("load", resolve, { once: true });
            img.addEventListener("error", resolve, { once: true });
            setTimeout(resolve, 4500);
          });

        const waitAudio = (aud) =>
          new Promise((resolve) => {
            if (!aud || aud.readyState >= 3) return resolve();
            const done = () => resolve();
            aud.addEventListener("canplaythrough", done, { once: true });
            aud.addEventListener("loadeddata", done, { once: true });
            aud.addEventListener("error", done, { once: true });
            try {
              aud.load();
            } catch (_) {}
            setTimeout(done, 1200);
          });

        const waitStoryFetch = (idx) =>
          fetch(`assets/audio/storytelling/${idx}.mp3`)
            .then((r) => (r.ok ? r.arrayBuffer() : null))
            .then((ab) => {
              if (ab) storyRawCache[idx] = ab;
            })
            .catch(() => {});

        const sIdx1 = getStoryAudioIdx(startAct, 0);
        const sIdx2 = getStoryAudioIdx(startAct, 1);
        const tasks = [
          () => waitImg(bqImg),
          () => waitImg(sullkaenImg),
          () => waitStoryFetch(sIdx1),
          () => waitStoryFetch(sIdx2),
        ];

        let doneCount = 0;
        const updateProg = () => {
          const pct = Math.min(
            100,
            Math.max(12, Math.round((doneCount / tasks.length) * 100)),
          );
          if (barEl) barEl.style.width = `${pct}%`;
          if (statusEl && !loaderEl.classList.contains("ready")) {
            statusEl.textContent = `Menyiapkan kisah & suara... ${pct}%`;
          }
        };
        updateProg();

        let readyTriggered = false;
        const markReady = () => {
          if (readyTriggered) return;
          readyTriggered = true;
          if (barEl) barEl.style.width = "100%";
          if (statusEl) statusEl.textContent = "Kisah siap dimulai";
          loaderEl.classList.add("ready");
        };

        Promise.all(
          tasks.map((fn) =>
            fn().finally(() => {
              doneCount++;
              updateProg();
            }),
          ),
        ).then(markReady);

        // Batas aman agar tidak pernah macet di koneksi sangat lambat
        setTimeout(markReady, 4500);

        let started = false;
        const startExperience = () => {
          if (started || !readyTriggered) return;
          started = true;
          SFX.init();
          if (typeof unlockAndRetryStoryAudio === "function") {
            unlockAndRetryStoryAudio();
          }
          loaderEl.classList.add("hidden");
          jumpToAct(startAct, true);
          requestAnimationFrame(animate);
        };

        if (startBtn) {
          startBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            startExperience();
          });
        }
        loaderEl.addEventListener("click", startExperience);
      })();
