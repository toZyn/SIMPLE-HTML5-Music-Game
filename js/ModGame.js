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
var STRUM_Y = 486;
var SCROLL_SPEED = 0.38;
var HIT_WINDOW = 180;
var SAME_KEY_NOTE_WINDOW = 80;
var LANE_CENTERS = [384, 448, 512, 576];
var DIRECTIONS = ["left", "down", "up", "right"];
var NOTE_COLORS = ["purple", "blue", "green", "red"];
var NOTE_PALETTE = [[194, 75, 153], [0, 255, 255], [18, 250, 5], [249, 57, 63]];
var PLAYER_KEYS = ["d", "f", "j", "k"];
var noteSkinImage;
var noteSkinFrames = {};
var tintedNoteFrames = {};
var pressedLanes = [false, false, false, false];
var laneConfirmUntil = [0, 0, 0, 0];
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
var playbackRequest = 0;
var lastJudgement = "";
var lastJudgementUntil = 0;

function setOverlayVisible(visible) {
    overlay.style.display = visible ? "block" : "none";
}

function showError(error) {
    pauseTracks();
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

function loadNoteSkin(callback) {
    var image;
    var xmlText;
    var loaded = 0;
    var failed = false;
    function resourceLoaded(error) {
        if (error) {
            if (!failed) {
                failed = true;
                callback(error);
            }
            return;
        }
        loaded++;
        if (loaded !== 2) return;

        var xml = new DOMParser().parseFromString(xmlText, "application/xml");
        var elements = xml.getElementsByTagName("SubTexture");
        var index;
        var attributeIndex;
        for (index = 0; index < elements.length; index++) {
            var element = elements[index];
            var frame = {};
            for (attributeIndex = 0; attributeIndex < element.attributes.length; attributeIndex++) {
                var attribute = element.attributes[attributeIndex];
                frame[attribute.name] = attribute.name === "name" ?
                    attribute.value : Number(attribute.value);
            }
            noteSkinFrames[frame.name] = frame;
        }
        var requiredFrames = [
            "arrowLEFT0000", "arrowDOWN0000", "arrowUP0000", "arrowRIGHT0000",
            "purple0000", "blue0000", "green0000", "red0000",
            "purple hold piece0000", "blue hold piece0000",
            "green hold piece0000", "red hold piece0000",
            "left press0000", "down press0000", "up press0000", "right press0000",
            "left confirm0000", "down confirm0000", "up confirm0000", "right confirm0000"
        ];
        for (index = 0; index < requiredFrames.length; index++) {
            if (!noteSkinFrames[requiredFrames[index]]) {
                callback(new Error("Falta el sprite " + requiredFrames[index] + " en NOTE_assets.xml"));
                return;
            }
        }
        noteSkinImage = image;
        for (index = 0; index < DIRECTIONS.length; index++) {
            var color = NOTE_PALETTE[index];
            var frameNames = [
                NOTE_COLORS[index] + "0000",
                NOTE_COLORS[index] + " hold piece0000",
                DIRECTIONS[index] + " press0000",
                DIRECTIONS[index] + " confirm0000"
            ];
            var frameIndex;
            for (frameIndex = 0; frameIndex < frameNames.length; frameIndex++) {
                var frameName = frameNames[frameIndex];
                var sourceFrame = noteSkinFrames[frameName];
                var frameWidth = Number(sourceFrame.frameWidth || sourceFrame.width);
                var frameHeight = Number(sourceFrame.frameHeight || sourceFrame.height);
                var tintedCanvas = document.createElement("canvas");
                var tintedContext;
                var pixels;
                var pixelIndex;
                tintedCanvas.width = frameWidth;
                tintedCanvas.height = frameHeight;
                tintedContext = tintedCanvas.getContext("2d");
                tintedContext.drawImage(
                    noteSkinImage,
                    sourceFrame.x, sourceFrame.y, sourceFrame.width, sourceFrame.height,
                    -Number(sourceFrame.frameX || 0), -Number(sourceFrame.frameY || 0),
                    sourceFrame.width, sourceFrame.height
                );
                pixels = tintedContext.getImageData(0, 0, frameWidth, frameHeight);
                for (pixelIndex = 0; pixelIndex < pixels.data.length; pixelIndex += 4) {
                    var brightness = Math.max(
                        pixels.data[pixelIndex],
                        pixels.data[pixelIndex + 1],
                        pixels.data[pixelIndex + 2]
                    ) / 255;
                    pixels.data[pixelIndex] = color[0] * brightness;
                    pixels.data[pixelIndex + 1] = color[1] * brightness;
                    pixels.data[pixelIndex + 2] = color[2] * brightness;
                }
                tintedContext.putImageData(pixels, 0, 0);
                tintedNoteFrames[frameName] = tintedCanvas;
            }
        }
        callback(null);
    }

    loadImage("../third_party/PsychEngine/NOTE_assets.png", function (error, loadedImage) {
        image = loadedImage;
        resourceLoaded(error);
    });
    var request = new XMLHttpRequest();
    request.open("GET", "assets/third_party/PsychEngine/NOTE_assets.xml", true);
    request.onreadystatechange = function () {
        if (request.readyState !== 4) return;
        if ((request.status >= 200 && request.status < 300) || (request.status === 0 && request.responseText)) {
            xmlText = request.responseText;
            resourceLoaded(null);
        } else {
            resourceLoaded(new Error("No se pudo cargar NOTE_assets.xml"));
        }
    };
    request.onerror = function () { resourceLoaded(new Error("No se pudo cargar NOTE_assets.xml")); };
    request.send();
}

function prepareNotes() {
    var sectionIndex;
    var noteIndex;
    var noteKeys = {};
    notes = [];
    for (sectionIndex = 0; sectionIndex < chart.notes.length; sectionIndex++) {
        var section = chart.notes[sectionIndex];
        for (noteIndex = 0; noteIndex < section.sectionNotes.length; noteIndex++) {
            var item = section.sectionNotes[noteIndex];
            var rawLane = Number(item[1]);
            var playerSide = section.mustHitSection !== (rawLane > 3);
            var noteTime = Number(item[0]) + Number(chart.offset || 0);
            var noteLane = rawLane % 4;
            var noteSide = playerSide ? "player" : "opponent";
            var key = noteTime + ":" + noteLane + ":" + noteSide;
            if (noteKeys[key]) {
                noteKeys[key].sustain = Math.max(noteKeys[key].sustain, Number(item[2]) || 0);
                continue;
            }
            noteKeys[key] = {
                time: noteTime,
                lane: noteLane,
                side: noteSide,
                sustain: Math.max(0, Number(item[2]) || 0),
                hit: false,
                resolved: false,
                holding: false
            };
            notes.push(noteKeys[key]);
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

function drawNoteTexture(name, x, y, width, height) {
    var frame = noteSkinFrames[name];
    if (!frame || !noteSkinImage) return;
    if (tintedNoteFrames[name]) {
        ctx.drawImage(
            tintedNoteFrames[name],
            x - width / 2, y - height / 2, width, height
        );
        return;
    }
    var scaleX = width / Number(frame.frameWidth || frame.width);
    var scaleY = height / Number(frame.frameHeight || frame.height);
    var frameWidth = Number(frame.frameWidth || frame.width);
    var frameHeight = Number(frame.frameHeight || frame.height);
    ctx.drawImage(
        noteSkinImage,
        frame.x, frame.y, frame.width, frame.height,
        x - frameWidth * scaleX / 2 - Number(frame.frameX || 0) * scaleX,
        y - frameHeight * scaleY / 2 - Number(frame.frameY || 0) * scaleY,
        frame.width * scaleX, frame.height * scaleY
    );
}

function drawNotes(now) {
    var lane;
    var noteIndex;
    for (lane = 0; lane < 4; lane++) {
        var direction = DIRECTIONS[lane];
        var receptorFrame = "arrow" + direction.toUpperCase() + "0000";
        if (now < laneConfirmUntil[lane]) {
            receptorFrame = direction + " confirm0000";
        } else if (pressedLanes[lane]) {
            receptorFrame = direction + " press0000";
        }
        drawNoteTexture(receptorFrame, LANE_CENTERS[lane], STRUM_Y, 48, 48);
    }
    for (noteIndex = 0; noteIndex < notes.length; noteIndex++) {
        var note = notes[noteIndex];
        if (note.resolved) continue;
        var y = STRUM_Y - (note.time - now) * SCROLL_SPEED;
        if (y < -100 || y > canvas.height + 100) continue;
        var x = LANE_CENTERS[note.lane];
        if (note.sustain > 0) {
            var endY = STRUM_Y - (note.time + note.sustain - now) * SCROLL_SPEED;
            ctx.save();
            ctx.globalAlpha = 0.8;
            drawNoteTexture(
                NOTE_COLORS[note.lane] + " hold piece0000",
                x,
                (y + endY) / 2,
                14,
                Math.max(8, Math.abs(endY - y))
            );
            ctx.restore();
        }
        if (!note.hit) {
            drawNoteTexture(NOTE_COLORS[note.lane] + "0000", x, y, 42, 42);
        }
    }
}

function drawHud(now) {
    ctx.save();
    ctx.globalAlpha = hudAlpha;
    ctx.fillStyle = "#fff";
    ctx.font = "bold 20px Arial";
    ctx.textAlign = "left";
    ctx.fillText("Puntos " + score + "   Combo " + combo + "   Fallos " + misses, 18, 30);
    ctx.font = "14px Arial";
    ctx.textAlign = "center";
    ctx.fillText("D   F   J   K · Turnos de ambos personajes", canvas.width / 2, STRUM_Y - 42);
    if (now < lastJudgementUntil) {
        ctx.font = "bold 18px Arial";
        ctx.fillText(lastJudgement, canvas.width / 2, 74);
    }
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
        if (!note.hit && now > note.time + HIT_WINDOW) {
            note.resolved = true;
            combo = 0;
            misses++;
        } else if (note.holding && now >= note.time + note.sustain) {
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
        drawHud(now);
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
    state = "loadingAudio";
    message.innerHTML = "Preparando la música...";
    startButton.disabled = true;
    loadAudioTracks(function (error) {
        if (error) {
            showError(error.message);
            return;
        }
        state = "ready";
        message.innerHTML = "Pulsa Iniciar para cargar y empezar la música. Usa D, F, J y K cuando las flechas lleguen a los receptores.";
        startButton.disabled = false;
        startButton.textContent = "Iniciar";
        render(0);
    });
}

function audioSource(audio, path) {
    var oggSupport = "";
    var mp3Support = "";
    if (audio.canPlayType) {
        oggSupport = audio.canPlayType('audio/ogg; codecs="vorbis"');
        mp3Support = audio.canPlayType("audio/mpeg");
    }
    if (oggSupport && oggSupport !== "no") return ASSET_ROOT + path + ".ogg";
    if (!mp3Support || mp3Support !== "no") return ASSET_ROOT + path + ".mp3";
    if (oggSupport !== "no") return ASSET_ROOT + path + ".ogg";
    return ASSET_ROOT + path + ".mp3";
}

function loadCompatibleAudio(audio, path, onError) {
    var source = audioSource(audio, path);
    var fallbackSource = ASSET_ROOT + path + ".mp3";
    var fallbackTried = source === fallbackSource;

    audio.onerror = function () {
        if (!fallbackTried) {
            fallbackTried = true;
            source = fallbackSource;
            audio.src = source;
            if (audio.load) audio.load();
            return;
        }
        if (onError) onError();
    };
    audio.src = source;
    if (audio.load) audio.load();
}

function loadAudioTracks(callback) {
    var tracks = [
        { audio: instrumental, path: "songs/song342/Inst" },
        { audio: vocals, path: "songs/song342/Voices" }
    ];
    var initializationDone = false;
    var initializationError = null;
    var index;

    if (!instrumental || !instrumental.play || !vocals || !vocals.play) {
        callback(new Error("este navegador no admite reproducción de audio HTML5."));
        return;
    }

    for (index = 0; index < tracks.length; index++) {
        (function (track) {
            loadCompatibleAudio(track.audio, track.path, function () {
                var error = new Error("no se pudo reproducir el archivo de música " +
                    track.path.substring(track.path.lastIndexOf("/") + 1) +
                    ". Comprueba que el navegador admita MP3.");
                if (!initializationDone) {
                    initializationError = error;
                    return;
                }
                if (state === "loadingAudio" || state === "ready" || state === "playing") {
                    showError(error.message);
                }
            });
        }(tracks[index]));
    }
    initializationDone = true;
    callback(initializationError);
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
                                            loadNoteSkin(function (noteSkinError) {
                                                if (noteSkinError) {
                                                    showError(noteSkinError.message);
                                                    return;
                                                }
                                                loadScreamer(function (screamerError) {
                                                    if (screamerError) {
                                                        showError(screamerError.message);
                                                        return;
                                                    }
                                                    stage = stages.carlos;
                                                    loadCompatibleAudio(screamerAudio, "sounds/scrimer", function () {
                                                        showError("no se pudo reproducir el efecto de sonido del mod.");
                                                    });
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
    });
}

function startGame() {
    if (state !== "ready" && state !== "finished") return;
    pauseTracks();
    instrumental.currentTime = 0;
    vocals.currentTime = 0;
    var index;
    for (index = 0; index < notes.length; index++) {
        notes[index].hit = false;
        notes[index].resolved = false;
        notes[index].holding = false;
    }
    for (index = 0; index < 4; index++) {
        pressedLanes[index] = false;
        laneConfirmUntil[index] = 0;
    }
    score = 0;
    combo = 0;
    misses = 0;
    lastJudgement = "";
    lastJudgementUntil = 0;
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
    var request = ++playbackRequest;
    var remaining = 2;
    var settled = false;
    function started(error) {
        if (request !== playbackRequest || state !== "playing") return;
        if (error && !settled) {
            settled = true;
            pauseTracks();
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

function pauseTracks() {
    playbackRequest++;
    if (instrumental && instrumental.pause) instrumental.pause();
    if (vocals && vocals.pause) vocals.pause();
}

function pressLane(lane) {
    if (state !== "playing") return;
    var now = instrumental.currentTime * 1000;
    var sides = ["opponent", "player"];
    var sideIndex;
    var index;
    for (sideIndex = 0; sideIndex < sides.length; sideIndex++) {
        var closest = null;
        var closestDistance = HIT_WINDOW + 1;
        for (index = 0; index < notes.length; index++) {
            var candidate = notes[index];
            var distance = Math.abs(candidate.time - now);
            if (candidate.side === sides[sideIndex] && candidate.lane === lane &&
                !candidate.hit && !candidate.resolved && distance <= HIT_WINDOW && distance < closestDistance) {
                closest = candidate;
                closestDistance = distance;
            }
        }
        if (closest) {
            for (index = 0; index < notes.length; index++) {
                var note = notes[index];
                var distanceToTarget = Math.abs(note.time - closest.time);
                if (note.side !== sides[sideIndex] || note.lane !== lane ||
                    note.hit || note.resolved || distanceToTarget > SAME_KEY_NOTE_WINDOW ||
                    Math.abs(note.time - now) > HIT_WINDOW) continue;
                note.hit = true;
                if (note.sustain > 0) note.holding = true;
                else note.resolved = true;
                var noteDistance = Math.abs(note.time - now);
                score += noteDistance <= 45 ? 350 :
                    (noteDistance <= 90 ? 200 : (noteDistance <= 140 ? 100 : 50));
                combo++;
                if (note.side === "opponent") {
                    activateAnimation(characters.opponent, lane, now);
                } else {
                    activateAnimation(characters.player, lane, now);
                }
            }
            var offset = now - closest.time;
            var judgement = closestDistance <= 45 ? "SICK" :
                (closestDistance <= 90 ? "GOOD" : (closestDistance <= 140 ? "BAD" : "SHIT"));
            lastJudgement = judgement + " · " + (offset > 0 ? "+" : "") +
                Math.round(offset) + " ms";
            lastJudgementUntil = now + 650;
            laneConfirmUntil[lane] = now + 120;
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
            if (pressedLanes[lane]) return;
            pressedLanes[lane] = true;
            pressLane(lane);
        } else if ((event.keyCode === 27 || event.key === "Escape") && (state === "playing" || state === "paused")) {
            if (event.preventDefault) event.preventDefault();
            if (state === "playing") {
                pauseTracks();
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
        pressedLanes[lane] = false;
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
