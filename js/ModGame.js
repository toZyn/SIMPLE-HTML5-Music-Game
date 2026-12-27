"use strict";

var canvas = document.getElementById("gameCanvas");
var ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
var overlay = document.getElementById("overlay");
var message = document.getElementById("message");
var startButton = document.getElementById("startButton");
var instrumental = document.getElementById("instrumental");
var vocals = document.getElementById("vocals");
var screamerAudio = document.getElementById("screamerAudio");
var requestFrame = window.requestAnimationFrame ||
    window.webkitRequestAnimationFrame ||
    window.mozRequestAnimationFrame ||
    function (callback) { return window.setTimeout(callback, 16); };

var ASSET_ROOT = "assets/sonimodbuild36/";
var SCALE = canvas.width / 1280;
var STRUM_Y = 372;
var SCROLL_SPEED = 0.38;
var LANE_CENTERS = {
    opponent: [144, 192, 240, 288],
    player: [672, 720, 768, 816]
};
var DIRECTIONS = ["left", "down", "up", "right"];
var ARROW_COLORS = ["#c83dff", "#20d86a", "#ed334e", "#27d9ed"];
var PLAYER_KEYS = ["d", "f", "j", "k"];
var stage;
var stages = {};
var chart;
var characters;
var screamer;
var notes = [];
var state = "loading";
var score = 0;
var combo = 0;
var misses = 0;
var eventIndex = 0;
var cameraZoomUntil = 0;
var shakeUntil = 0;
var shakeAmount = 0;
var glitchUntil = 0;
var screamStarted = -1;
var fadeAlpha = 0;
var fadeFrom = 0;
var fadeTo = 0;
var fadeStarted = 0;
var hudAlpha = 1;
var hudFrom = 1;
var hudTo = 1;
var hudFadeStarted = 0;
var hudFadeDuration = 0;
var gfSpeed = 2;
var gfBeat = 0;
var gfNextDance = 0;
var gfDanceSide = false;
var beatMessageShown = false;
var beatMessageUntil = 0;
var beatMessageText = "Message: cojo";

function setOverlayVisible(visible) {
    overlay.style.display = visible ? "block" : "none";
}

function showError(error) {
    state = "error";
    message.innerHTML = "No se pudo iniciar el mod: " + error;
    startButton.disabled = true;
    setOverlayVisible(true);
}

function loadJson(path, callback) {
    var request = new XMLHttpRequest();
    var complete = false;
    request.open("GET", ASSET_ROOT + path, true);
    request.onreadystatechange = function () {
        if (request.readyState !== 4 || complete) return;
        complete = true;
        if ((request.status >= 200 && request.status < 300) || (request.status === 0 && request.responseText)) {
            try {
                callback(null, JSON.parse(request.responseText));
            } catch (error) {
                callback(new Error("JSON inválido en " + path + ": " + error.message));
            }
        } else {
            callback(new Error("No se pudo cargar " + path));
        }
    };
    request.onerror = function () {
        if (complete) return;
        complete = true;
        callback(new Error("No se pudo cargar " + path));
    };
    request.send();
}

function loadImage(path, callback) {
    var image = new Image();
    image.onload = function () { callback(null, image); };
    image.onerror = function () { callback(new Error("No se pudo cargar la imagen " + path)); };
    image.src = ASSET_ROOT + path;
}

function frameNumber(name) {
    var match = name.match(/(\d+)$/);
    return match ? Number(match[1]) : 0;
}

function makeCharacter(definition, image, xmlText, callback) {
    var xml = new DOMParser().parseFromString(xmlText, "application/xml");
    var elements = xml.getElementsByTagName("SubTexture");
    var frames = [];
    var animations = {};
    var index;
    var key;
    var element;
    var frame;

    for (index = 0; index < elements.length; index++) {
        element = elements[index];
        frame = {};
        for (var attributeIndex = 0; attributeIndex < element.attributes.length; attributeIndex++) {
            var attribute = element.attributes[attributeIndex];
            frame[attribute.name] = attribute.name === "name" ? attribute.value : Number(attribute.value);
        }
        frames.push(frame);
    }
    if (!frames.length) {
        callback(new Error("El atlas de " + definition.image + " no contiene sprites"));
        return;
    }

    for (index = 0; index < definition.animations.length; index++) {
        var animation = definition.animations[index];
        var animationFrames = [];
        var prefix = animation.name;
        for (var frameIndex = 0; frameIndex < frames.length; frameIndex++) {
            if (frames[frameIndex].name.indexOf(prefix) === 0) {
                animationFrames.push(frames[frameIndex]);
            }
        }
        if (!animationFrames.length && animation.anim.indexOf("sing") === 0) {
            prefix = animation.anim.substring(4).toLowerCase();
            for (frameIndex = 0; frameIndex < frames.length; frameIndex++) {
                if (frames[frameIndex].name.indexOf(prefix) === 0) {
                    animationFrames.push(frames[frameIndex]);
                }
            }
        }
        if (!animationFrames.length && animation.anim === "idle") {
            for (frameIndex = 0; frameIndex < frames.length; frameIndex++) {
                if (frames[frameIndex].name.toLowerCase().indexOf("idle") === 0) {
                    animationFrames.push(frames[frameIndex]);
                }
            }
        }
        if (animation.indices && animation.indices.length) {
            var indexedFrames = [];
            for (frameIndex = 0; frameIndex < animation.indices.length; frameIndex++) {
                if (animationFrames[animation.indices[frameIndex]]) {
                    indexedFrames.push(animationFrames[animation.indices[frameIndex]]);
                }
            }
            animationFrames = indexedFrames;
        }
        animationFrames.sort(function (a, b) { return frameNumber(a.name) - frameNumber(b.name); });
        if (animationFrames.length) animations[animation.anim] = animationFrames;
    }

    for (index = 0; index < DIRECTIONS.length; index++) {
        key = "sing" + DIRECTIONS[index].toUpperCase();
        if (!animations[key]) {
            callback(new Error("Falta la animación " + key + " para " + definition.image));
            return;
        }
    }
    if (!animations.idle && animations.danceRight) animations.idle = animations.danceRight;
    if (!animations.idle) {
        callback(new Error("Falta la animación idle para " + definition.image));
        return;
    }
    callback(null, {
        character: definition,
        image: image,
        animations: animations,
        animation: "idle",
        animationStarted: 0,
        animationUntil: 0
    });
}

function loadCharacter(definitionPath, spritePath, callback) {
    loadJson(definitionPath, function (error, definition) {
        if (error) {
            callback(error);
            return;
        }
        var image;
        var xmlText;
        var loaded = 0;
        var failed = false;
        function resourceLoaded(resourceError) {
            if (resourceError) {
                if (!failed) {
                    failed = true;
                    callback(resourceError);
                }
                return;
            }
            loaded++;
            if (loaded === 2) makeCharacter(definition, image, xmlText, callback);
        }
        loadImage(spritePath + ".png", function (imageError, loadedImage) {
            image = loadedImage;
            resourceLoaded(imageError);
        });
        var request = new XMLHttpRequest();
        request.open("GET", ASSET_ROOT + spritePath + ".xml", true);
        request.onreadystatechange = function () {
            if (request.readyState !== 4) return;
            if ((request.status >= 200 && request.status < 300) || (request.status === 0 && request.responseText)) {
                xmlText = request.responseText;
                resourceLoaded(null);
            } else {
                resourceLoaded(new Error("No se pudo cargar " + spritePath + ".xml"));
            }
        };
        request.onerror = function () { resourceLoaded(new Error("No se pudo cargar " + spritePath + ".xml")); };
        request.send();
    });
}

function prepareNotes() {
    var sectionIndex;
    var noteIndex;
    notes = [];
    for (sectionIndex = 0; sectionIndex < chart.notes.length; sectionIndex++) {
        var section = chart.notes[sectionIndex];
        for (noteIndex = 0; noteIndex < section.sectionNotes.length; noteIndex++) {
            var item = section.sectionNotes[noteIndex];
            var rawLane = Number(item[1]);
            var playerSide = section.mustHitSection !== (rawLane > 3);
            notes.push({
                time: Number(item[0]) + Number(chart.offset || 0),
                lane: rawLane % 4,
                side: playerSide ? "player" : "opponent",
                sustain: Math.max(0, Number(item[2]) || 0),
                hit: false,
                resolved: false,
                holding: false
            });
        }
    }
    notes.sort(function (a, b) { return a.time - b.time; });
}

function drawStage() {
    var index;
    for (index = 0; index < stage.objects.length; index++) {
        var object = stage.objects[index];
        if (object.type !== "sprite" || !object.image) continue;
        var image = stage.images[object.image];
        if (!image) continue;
        var scaleX = Number(object.scale && object.scale[0] || 1) * SCALE;
        var scaleY = Number(object.scale && object.scale[1] || 1) * SCALE;
        var width = image.width * scaleX;
        var height = image.height * scaleY;
        var x = Number(object.x || 0) * SCALE;
        var y = Number(object.y || 0) * SCALE;
        ctx.save();
        ctx.globalAlpha = object.alpha === undefined ? 1 : Number(object.alpha);
        if (object.flipX) {
            ctx.translate(x * 2 + width, 0);
            ctx.scale(-1, 1);
        }
        ctx.drawImage(image, x, y, width, height);
        ctx.restore();
    }
}

function activateAnimation(actor, lane, now) {
    actor.animation = "sing" + DIRECTIONS[lane].toUpperCase();
    actor.animationStarted = now;
    actor.animationUntil = now + 240;
}

function drawCharacter(actor, side, now) {
    var animationName = now < actor.animationUntil ? actor.animation : "idle";
    var frames = actor.animations[animationName] || actor.animations.idle;
    if (actor.animation !== animationName) {
        actor.animation = animationName;
        actor.animationStarted = now;
    }
    var fps = animationName === "idle" ? 8 : 24;
    var frameIndex = Math.floor((now - actor.animationStarted) * fps / 1000);
    frameIndex = ((frameIndex % frames.length) + frames.length) % frames.length;
    var frame = frames[frameIndex];
    var frameScale = SCALE * Number(actor.character.scale || 1);
    var frameWidth = Number(frame.frameWidth || frame.width);
    var frameHeight = Number(frame.frameHeight || frame.height);
    var position = side === "opponent" ? stage.opponent :
        (side === "girlfriend" ? stage.girlfriend : stage.boyfriend);
    var x = (Number(position[0]) + Number(actor.character.position && actor.character.position[0] || 0)) * SCALE;
    var feetY = canvas.height - 10;
    var y = feetY - frameHeight * frameScale;
    var frameX = Number(frame.frameX || 0);
    var frameY = Number(frame.frameY || 0);
    var flip = side === "player" ? !actor.character.flip_x : Boolean(actor.character.flip_x);

    ctx.save();
    if (flip) {
        ctx.translate(x * 2 + frameWidth * frameScale, 0);
        ctx.scale(-1, 1);
    }
    ctx.drawImage(
        actor.image,
        frame.x, frame.y, frame.width, frame.height,
        x - frameX * frameScale, y - frameY * frameScale,
        frame.width * frameScale, frame.height * frameScale
    );
    ctx.restore();
}

function drawArrow(direction, x, y, size, color, alpha) {
    var rotations = [3, 2, 0, 1];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotations[direction] * Math.PI / 2);
    ctx.globalAlpha = alpha === undefined ? 1 : alpha;
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.lineTo(size * 0.82, -size * 0.12);
    ctx.lineTo(size * 0.38, -size * 0.12);
    ctx.lineTo(size * 0.38, size);
    ctx.lineTo(-size * 0.38, size);
    ctx.lineTo(-size * 0.38, -size * 0.12);
    ctx.lineTo(-size * 0.82, -size * 0.12);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.strokeStyle = "#101018";
    ctx.lineWidth = 3;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
}

function drawNotes(now) {
    var sides = ["opponent", "player"];
    var sideIndex;
    var lane;
    var noteIndex;
    for (sideIndex = 0; sideIndex < sides.length; sideIndex++) {
        for (lane = 0; lane < 4; lane++) {
            drawArrow(lane, LANE_CENTERS[sides[sideIndex]][lane], STRUM_Y, 17, ARROW_COLORS[lane], 0.7);
        }
    }
    for (noteIndex = 0; noteIndex < notes.length; noteIndex++) {
        var note = notes[noteIndex];
        if (note.resolved) continue;
        var y = STRUM_Y - (note.time - now) * SCROLL_SPEED;
        if (y < -100 || y > canvas.height + 100) continue;
        var x = LANE_CENTERS[note.side][note.lane];
        if (note.sustain > 0) {
            var endY = STRUM_Y - (note.time + note.sustain - now) * SCROLL_SPEED;
            ctx.save();
            ctx.globalAlpha = 0.65;
            ctx.fillStyle = ARROW_COLORS[note.lane];
            ctx.fillRect(x - 6, Math.min(y, endY), 12, Math.abs(endY - y));
            ctx.restore();
        }
        if (!note.hit) drawArrow(note.lane, x, y, 17, ARROW_COLORS[note.lane]);
    }
}

function drawHud() {
    ctx.save();
    ctx.globalAlpha = hudAlpha;
    ctx.fillStyle = "#fff";
    ctx.font = "bold 20px Arial";
    ctx.textAlign = "left";
    ctx.fillText("Puntos " + score + "   Combo " + combo + "   Fallos " + misses, 18, 30);
    ctx.font = "14px Arial";
    ctx.fillText("RIVAL · D F J K", 145, 347);
    ctx.fillText("JUGADOR · D F J K", 669, 347);
    if (state === "paused") {
        ctx.fillStyle = "rgba(0,0,0,0.65)";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.textAlign = "center";
        ctx.font = "bold 36px Arial";
        ctx.fillStyle = "#fff";
        ctx.fillText("PAUSA · pulsa Esc para continuar", canvas.width / 2, canvas.height / 2);
    }
    ctx.restore();
}

function updateVisualTransitions(now) {
    if (now < fadeStarted + 50) {
        fadeAlpha = fadeFrom + (fadeTo - fadeFrom) * Math.max(0, now - fadeStarted) / 50;
    } else {
        fadeAlpha = fadeTo;
    }
    if (hudFadeDuration > 0 && now < hudFadeStarted + hudFadeDuration) {
        hudAlpha = hudFrom + (hudTo - hudFrom) * Math.max(0, now - hudFadeStarted) / hudFadeDuration;
    } else {
        hudAlpha = hudTo;
    }
}

function processChartEvents(now) {
    while (eventIndex < chart.events.length && Number(chart.events[eventIndex][0]) <= now) {
        var eventTime = Number(chart.events[eventIndex][0]);
        var eventList = chart.events[eventIndex][1];
        var itemIndex;
        for (itemIndex = 0; itemIndex < eventList.length; itemIndex++) {
            var item = eventList[itemIndex];
            var eventName = String(item[0]).toLowerCase();
            var value1 = String(item[1] || "");
            var value2 = String(item[2] || "");
            updateVisualTransitions(eventTime);
            if (eventName === "change stage json" && stages[value1]) {
                stage = stages[value1];
                glitchUntil = eventTime + 75;
            } else if (eventName === "set gf speed") {
                gfSpeed = Math.max(1, Number(value1) || 1);
            } else if (eventName === "change character" && String(item[1]).toLowerCase() === "dad" &&
                characters[String(item[2]).toLowerCase()]) {
                characters.opponent = characters[String(item[2]).toLowerCase()];
            } else if (eventName === "play animation" && String(item[2]).toLowerCase() === "gf" &&
                characters.gf.animations[value1]) {
                characters.gf.animation = value1;
                characters.gf.animationStarted = eventTime;
                characters.gf.animationUntil = eventTime + 500;
            } else if (eventName === "add camera zoom") {
                cameraZoomUntil = eventTime + 180;
            } else if (eventName === "screen shake") {
                var shakeValues = value1.split(",");
                shakeUntil = eventTime + Number(shakeValues[0] || 0) * 1000;
                shakeAmount = Number(shakeValues[1] || 0) * canvas.height;
            } else if (eventName === "fadefx") {
                fadeFrom = fadeAlpha;
                fadeTo = fadeAlpha > 0.5 ? 0 : 1;
                fadeStarted = eventTime;
            } else if (eventName === "ui b gon") {
                hudFrom = hudAlpha;
                hudTo = Number(value1) === 0 ? 0 : 1;
                hudFadeStarted = eventTime;
                hudFadeDuration = Math.max(0, Number(value2) * 1000);
            } else if (eventName === "sonicspook" && screamer) {
                var screamerDuration = screamer.frames.length * 1000 / 50;
                if (now - eventTime <= screamerDuration) {
                    screamStarted = eventTime;
                    beatMessageText = "Message: cojo";
                    beatMessageUntil = eventTime + 1500;
                }
                try {
                    screamerAudio.currentTime = Math.max(0, now - eventTime) / 1000;
                    var soundPlayback = now - eventTime <= screamerDuration ? screamerAudio.play() : null;
                    if (soundPlayback && soundPlayback.catch) {
                        soundPlayback.catch(function (error) {
                            beatMessageText = "No se pudo reproducir el efecto de audio: " +
                                (error.message || "formato no compatible");
                            beatMessageUntil = eventTime + 3000;
                        });
                    }
                } catch (error) {
                    screamStarted = eventTime;
                    beatMessageText = "No se pudo reproducir el efecto de audio: " +
                        (error.message || "formato no compatible");
                    beatMessageUntil = eventTime + 3000;
                }
            }
        }
        eventIndex++;
    }
    updateVisualTransitions(now);
}

function drawScreamer(now) {
    if (!screamer || screamStarted < 0) return;
    var frameIndex = Math.floor((now - screamStarted) * 50 / 1000);
    if (frameIndex >= screamer.frames.length) {
        screamStarted = -1;
        return;
    }
    var frame = screamer.frames[frameIndex];
    var frameScale = SCALE;
    var frameWidth = Number(frame.frameWidth || frame.width);
    var frameHeight = Number(frame.frameHeight || frame.height);
    ctx.drawImage(
        screamer.image,
        frame.x, frame.y, frame.width, frame.height,
        -Number(frame.frameX || 0) * frameScale,
        -Number(frame.frameY || 0) * frameScale,
        frameWidth * frameScale, frameHeight * frameScale
    );
}

function update(now) {
    processChartEvents(now);
    var beatLength = 60000 / Number(chart.bpm || 200);
    if (!beatMessageShown && now >= beatLength * 64) {
        beatMessageShown = true;
        beatMessageUntil = beatLength * 64 + 1500;
    }
    if (now >= gfNextDance) {
        var passedBeats = Math.floor((now - gfNextDance) / beatLength) + 1;
        gfBeat += passedBeats;
        gfNextDance += passedBeats * beatLength;
        if (gfBeat % gfSpeed === 0 && now >= characters.gf.animationUntil) {
            characters.gf.animation = gfDanceSide ? "danceLeft" : "danceRight";
            characters.gf.animationStarted = now;
            characters.gf.animationUntil = now + beatLength * gfSpeed;
            gfDanceSide = !gfDanceSide;
        }
    }
    var index;
    for (index = 0; index < notes.length; index++) {
        var note = notes[index];
        if (note.resolved) continue;
        if (!note.hit && now > note.time + 180) {
            note.resolved = true;
            combo = 0;
            misses++;
        } else if (note.side === "player" && note.holding && now >= note.time + note.sustain) {
            note.resolved = true;
            note.holding = false;
        }
    }
}

function render(now) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    var zoom = now < cameraZoomUntil ? 1.04 : 1;
    var shakeX = now < shakeUntil ? (Math.random() - 0.5) * shakeAmount : 0;
    var shakeY = now < shakeUntil ? (Math.random() - 0.5) * shakeAmount : 0;
    ctx.save();
    ctx.translate(canvas.width / 2 + shakeX, canvas.height / 2 + shakeY);
    ctx.scale(zoom, zoom);
    ctx.translate(-canvas.width / 2, -canvas.height / 2);
    drawStage();
    drawCharacter(characters.gf, "girlfriend", now);
    drawCharacter(characters.opponent, "opponent", now);
    drawCharacter(characters.player, "player", now);
    ctx.restore();
    if (state === "playing" || state === "paused") {
        drawNotes(now);
        drawHud();
    }
    if (now < glitchUntil) {
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.globalCompositeOperation = "multiply";
        ctx.fillStyle = "#3000f2";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();
    }
    if (fadeAlpha > 0) {
        ctx.save();
        ctx.globalAlpha = fadeAlpha;
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();
    }
    if (screamStarted >= 0) drawScreamer(now);
    if (now < beatMessageUntil) {
        ctx.save();
        ctx.fillStyle = "rgba(0,0,0,0.75)";
        ctx.fillRect(350, 50, 260, 56);
        ctx.fillStyle = "#fff";
        ctx.textAlign = "center";
        ctx.font = "bold 24px Arial";
        ctx.fillText(beatMessageText, canvas.width / 2, 86);
        ctx.restore();
    }
}

function gameLoop() {
    if (state !== "playing") return;
    var now = instrumental.currentTime * 1000;
    update(now);
    render(now);
    if (instrumental.ended) {
        state = "finished";
        message.innerHTML = "¡Canción terminada! Puntos: " + score + " · Fallos: " + misses;
        startButton.textContent = "Jugar otra vez";
        setOverlayVisible(true);
        render(now);
        return;
    }
    requestFrame(gameLoop);
}

function onLoaded() {
    prepareNotes();
    instrumental.src = ASSET_ROOT + "songs/song342/Inst.ogg";
    vocals.src = ASSET_ROOT + "songs/song342/Voices.ogg";
    state = "ready";
    message.innerHTML = "Juega los turnos de ambos personajes con D, F, J y K. Las notas de cada lado animan al personaje correspondiente y el escenario cambia durante la canción.";
    startButton.disabled = false;
    startButton.textContent = "Iniciar";
    render(0);
}

function loadStageImages(stageData, path, names, index, callback) {
    if (index >= names.length) {
        callback(null);
        return;
    }
    loadImage(path + names[index] + ".png", function (error, image) {
        if (error) {
            callback(error);
            return;
        }
        stageData.images[path.substring(7) + names[index]] = image;
        loadStageImages(stageData, path, names, index + 1, callback);
    });
}

function loadScreamer(callback) {
    loadImage("images/javiergrito.png", function (imageError, image) {
        if (imageError) {
            callback(imageError);
            return;
        }
        var request = new XMLHttpRequest();
        var complete = false;
        request.open("GET", ASSET_ROOT + "images/javiergrito.xml", true);
        request.onreadystatechange = function () {
            if (request.readyState !== 4 || complete) return;
            complete = true;
            if (!((request.status >= 200 && request.status < 300) || (request.status === 0 && request.responseText))) {
                callback(new Error("No se pudo cargar el atlas del evento sonicSpook"));
                return;
            }
            var xml = new DOMParser().parseFromString(request.responseText, "application/xml");
            var elements = xml.getElementsByTagName("SubTexture");
            var frames = [];
            for (var index = 0; index < elements.length; index++) {
                var element = elements[index];
                if (element.getAttribute("name").indexOf("Screamer") !== 0) continue;
                var frame = {};
                for (var attributeIndex = 0; attributeIndex < element.attributes.length; attributeIndex++) {
                    var attribute = element.attributes[attributeIndex];
                    frame[attribute.name] = attribute.name === "name" ? attribute.value : Number(attribute.value);
                }
                frames.push(frame);
            }
            frames.sort(function (a, b) { return frameNumber(a.name) - frameNumber(b.name); });
            if (!frames.length) {
                callback(new Error("El atlas sonicSpook no contiene la animación Screamer"));
                return;
            }
            screamer = { image: image, frames: frames };
            callback(null);
        };
        request.onerror = function () {
            if (complete) return;
            complete = true;
            callback(new Error("No se pudo cargar el atlas del evento sonicSpook"));
        };
        request.send();
    });
}

function loadGame() {
    if (!ctx || !window.XMLHttpRequest || !window.DOMParser) {
        showError("Este navegador no admite canvas, XMLHttpRequest y DOMParser.");
        return;
    }
    loadJson("stages/carlos.json", function (stageError, loadedStage) {
        if (stageError) {
            showError(stageError.message);
            return;
        }
        stages.carlos = loadedStage;
        stages.carlos.images = {};
        loadJson("data/song342/song342.json", function (chartError, loadedChart) {
            if (chartError) {
                showError(chartError.message);
                return;
            }
            chart = loadedChart;
            loadJson("stages/javier.json", function (javierStageError, javierStage) {
                if (javierStageError) {
                    showError(javierStageError.message);
                    return;
                }
                stages.javier = javierStage;
                stages.javier.images = {};
                var sonicNames = ["sky", "floor2", "floor1", "eggman", "knuckle", "tail", "sticklol"];
                var javierNames = ["cielo", "plantasrojas", "piso", "huevo", "nudillo", "cola", "colas"];
                loadStageImages(stages.carlos, "images/SonicStages/", sonicNames, 0, function (sonicError) {
                    if (sonicError) {
                        showError(sonicError.message);
                        return;
                    }
                    loadStageImages(stages.javier, "images/Javier mundo/", javierNames, 0, function (javierError) {
                        if (javierError) {
                            showError(javierError.message);
                            return;
                        }
                        loadCharacter("characters/sonicexe.json", "images/characters/SonicAssets", function (opponentError, opponent) {
                            if (opponentError) {
                                showError(opponentError.message);
                                return;
                            }
                            loadCharacter("characters/javier2.json", "images/characters/javier", function (javier2Error, javier2) {
                                if (javier2Error) {
                                    showError(javier2Error.message);
                                    return;
                                }
                                loadCharacter("characters/BF.json", "images/characters/BOYFRIEND", function (playerError, player) {
                                    if (playerError) {
                                        showError(playerError.message);
                                        return;
                                    }
                                    loadCharacter("characters/javier.json", "images/characters/javier quieto", function (javierError, javier) {
                                        if (javierError) {
                                            showError(javierError.message);
                                            return;
                                        }
                                        loadCharacter("characters/gf.json", "images/characters/GF_assets", function (gfError, gf) {
                                            if (gfError) {
                                                showError(gfError.message);
                                                return;
                                            }
                                            characters = {
                                                opponent: opponent,
                                                sonicexe: opponent,
                                                javier: javier,
                                                javier2: javier2,
                                                player: player,
                                                gf: gf
                                            };
                                            loadScreamer(function (screamerError) {
                                                if (screamerError) {
                                                    showError(screamerError.message);
                                                    return;
                                                }
                                                stage = stages.carlos;
                                                screamerAudio.src = ASSET_ROOT + "sounds/scrimer.ogg";
                                                onLoaded();
                                            });
                                        });
                                    });
                                });
                            });
                        });
                    });
                });
            });
        });
    });
}

function startGame() {
    if (state !== "ready" && state !== "finished") return;
    instrumental.pause();
    vocals.pause();
    instrumental.currentTime = 0;
    vocals.currentTime = 0;
    var index;
    for (index = 0; index < notes.length; index++) {
        notes[index].hit = false;
        notes[index].resolved = false;
        notes[index].holding = false;
    }
    score = 0;
    combo = 0;
    misses = 0;
    eventIndex = 0;
    cameraZoomUntil = 0;
    shakeUntil = 0;
    glitchUntil = 0;
    screamStarted = -1;
    fadeAlpha = 0;
    fadeFrom = 0;
    fadeTo = 0;
    fadeStarted = 0;
    hudAlpha = 1;
    hudFrom = 1;
    hudTo = 1;
    hudFadeDuration = 0;
    gfSpeed = 2;
    gfBeat = 0;
    gfNextDance = 0;
    gfDanceSide = false;
    beatMessageShown = false;
    beatMessageUntil = 0;
    beatMessageText = "Message: cojo";
    characters.opponent = characters.sonicexe;
    characters.sonicexe.animation = "idle";
    characters.sonicexe.animationUntil = 0;
    characters.sonicexe.animationStarted = 0;
    characters.javier.animation = "idle";
    characters.javier.animationUntil = 0;
    characters.javier.animationStarted = 0;
    characters.javier2.animation = "idle";
    characters.javier2.animationUntil = 0;
    characters.javier2.animationStarted = 0;
    characters.player.animation = "idle";
    characters.player.animationUntil = 0;
    characters.player.animationStarted = 0;
    characters.gf.animation = "idle";
    characters.gf.animationUntil = 0;
    characters.gf.animationStarted = 0;
    stage = stages.carlos;
    state = "playing";
    setOverlayVisible(false);
    playTracks();
}

function playTracks() {
    var remaining = 2;
    var settled = false;
    function started(error) {
        if (error && !settled) {
            settled = true;
            instrumental.pause();
            vocals.pause();
            showError("el navegador bloqueó el audio (" + error.message + ")");
            return;
        }
        if (settled) return;
        remaining--;
        if (remaining === 0) {
            settled = true;
            requestFrame(gameLoop);
        }
    }
    function play(audio) {
        try {
            var result = audio.play();
            if (result && typeof result.then === "function") {
                result.then(function () { started(null); }, started);
            } else {
                started(null);
            }
        } catch (error) {
            started(error);
        }
    }
    play(instrumental);
    play(vocals);
}

function pressLane(lane) {
    if (state !== "playing") return;
    var now = instrumental.currentTime * 1000;
    var sides = ["opponent", "player"];
    var sideIndex;
    var index;
    for (sideIndex = 0; sideIndex < sides.length; sideIndex++) {
        var closest = null;
        var closestDistance = 181;
        for (index = 0; index < notes.length; index++) {
            var candidate = notes[index];
            var distance = Math.abs(candidate.time - now);
            if (candidate.side === sides[sideIndex] && candidate.lane === lane &&
                !candidate.hit && !candidate.resolved && distance <= 180 && distance < closestDistance) {
                closest = candidate;
                closestDistance = distance;
            }
        }
        if (closest) {
            var note = closest;
            note.hit = true;
            activateAnimation(note.side === "opponent" ? characters.opponent : characters.player, lane, now);
            score += 300;
            combo++;
            if (note.sustain > 0) note.holding = true;
            else note.resolved = true;
        }
    }
}

if (startButton) {
    startButton.onclick = function () {
        if (state === "finished") state = "ready";
        startGame();
    };
}

if (window.addEventListener) {
    window.addEventListener("keydown", function (event) {
        if (event.repeat) return;
        var key = event.key ? event.key.toLowerCase() : String.fromCharCode(event.keyCode).toLowerCase();
        var lane = PLAYER_KEYS.indexOf(key);
        if (lane >= 0) {
            if (event.preventDefault) event.preventDefault();
            pressLane(lane);
        } else if ((event.keyCode === 27 || event.key === "Escape") && (state === "playing" || state === "paused")) {
            if (event.preventDefault) event.preventDefault();
            if (state === "playing") {
                instrumental.pause();
                vocals.pause();
                state = "paused";
                render(instrumental.currentTime * 1000);
            } else {
                state = "playing";
                vocals.currentTime = instrumental.currentTime;
                playTracks();
            }
        }
    }, false);

    window.addEventListener("keyup", function (event) {
        var key = event.key ? event.key.toLowerCase() : String.fromCharCode(event.keyCode).toLowerCase();
        var lane = PLAYER_KEYS.indexOf(key);
        if (lane < 0) return;
        var now = instrumental.currentTime * 1000;
        var index;
        for (index = 0; index < notes.length; index++) {
            var note = notes[index];
            if (note.lane === lane && note.holding &&
                now < note.time + note.sustain) {
                note.holding = false;
                note.resolved = true;
                combo = 0;
                misses++;
            }
        }
    }, false);
}

loadGame();
