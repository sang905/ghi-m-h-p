// =====================
// ỨNG DỤNG GHI ÂM & TÓM TẮT CUỘC HỌP VIET HAN
//
// File script này chứa toàn bộ logic phía client cho ứng dụng ghi âm,
// theo dõi thời gian nói, nhận dạng giọng nói (nếu trình duyệt hỗ trợ),
// tóm tắt nội dung cuộc họp và xuất bản tóm tắt thành ảnh PNG.
//
// Lưu ý: Một số tính năng như ghi âm và nhận dạng giọng nói phụ thuộc
// vào quyền truy cập microphone và Web Speech API của trình duyệt. Trên
// điện thoại, cần dùng trình duyệt hỗ trợ (Chrome trên Android) và cấp
// quyền microphone khi được hỏi.

// =====================
// BIẾN TOÀN CỤC
// =====================

let mediaRecorder = null;        // Đối tượng MediaRecorder dùng để ghi âm
let audioChunks = [];           // Mảng chứa dữ liệu âm thanh đã ghi
let isRecording = false;        // Trạng thái đang ghi âm hay không

let speakers = {};              // Lưu thông tin người tham gia và thời gian nói { name: { timeMs: number } }
let currentSpeaker = "";        // Người đang nói hiện tại
let speakerTimer = null;        // Timer tính thời gian nói của từng người

// Web Speech API cho nhận dạng giọng nói (nếu có)
let recognition = null;
let speechSupported = false;

// =====================
// HÀM HỖ TRỢ
// =====================

// Định dạng thời gian từ mili-giây sang mm:ss
function formatTime(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

// Cập nhật bảng thống kê thời gian nói và người nói nhiều nhất
function updateSpeakerStats() {
  const ul = document.getElementById("speakerStats");
  ul.innerHTML = "";

  let topName = "";
  let topTime = 0;

  Object.entries(speakers).forEach(([name, data]) => {
    const li = document.createElement("li");
    const time = data.timeMs || 0;
    if (time > topTime) {
      topTime = time;
      topName = name;
    }
    li.innerHTML = `<span>${name}</span><span>${formatTime(time)}</span>`;
    ul.appendChild(li);
  });

  const topSpeakerSpan = document.getElementById("topSpeaker");
  if (topTime > 0) {
    topSpeakerSpan.textContent = `${topName} (${formatTime(topTime)})`;
  } else {
    topSpeakerSpan.textContent = "Chưa có dữ liệu";
  }
}

// Cập nhật trạng thái hiển thị cho ghi âm
function setStatus(text, type = "idle") {
  const statusEl = document.getElementById("recordStatus");
  statusEl.textContent = text;
  statusEl.classList.remove("status-idle", "status-recording", "status-saving");
  if (type === "recording") statusEl.classList.add("status-recording");
  else if (type === "saving") statusEl.classList.add("status-saving");
  else statusEl.classList.add("status-idle");
}

// Thêm một người tham gia mới
function addParticipant(name) {
  if (!name.trim()) return;
  if (speakers[name]) return; // đã tồn tại
  speakers[name] = { timeMs: 0 };
  // Thêm pill hiển thị người tham gia
  const list = document.getElementById("participantsList");
  const pill = document.createElement("div");
  pill.className = "pill";
  pill.innerHTML = `<span>${name}</span><button type="button" data-name="${name}">×</button>`;
  list.appendChild(pill);
  // Thêm option cho dropdown chọn người đang nói
  const select = document.getElementById("currentSpeakerSelect");
  const option = document.createElement("option");
  option.value = name;
  option.textContent = name;
  select.appendChild(option);
  updateSpeakerStats();
}

// Xóa người tham gia
function removeParticipant(name) {
  if (!speakers[name]) return;
  delete speakers[name];
  if (currentSpeaker === name) {
    currentSpeaker = "";
    document.getElementById("currentSpeakerSelect").value = "";
  }
  // Xóa pill
  const list = document.getElementById("participantsList");
  [...list.querySelectorAll("button[data-name]")].forEach((btn) => {
    if (btn.dataset.name === name) {
      list.removeChild(btn.parentElement);
    }
  });
  // Xóa option trong select
  const select = document.getElementById("currentSpeakerSelect");
  [...select.options].forEach((opt) => {
    if (opt.value === name) {
      select.removeChild(opt);
    }
  });
  updateSpeakerStats();
}

// Bắt đầu timer cập nhật thời gian nói
function startSpeakerTimer() {
  if (speakerTimer) clearInterval(speakerTimer);
  const interval = 250; // ms
  speakerTimer = setInterval(() => {
    if (!currentSpeaker || !speakers[currentSpeaker]) return;
    speakers[currentSpeaker].timeMs += interval;
    updateSpeakerStats();
  }, interval);
}

// Dừng timer khi kết thúc ghi âm
function stopSpeakerTimer() {
  if (speakerTimer) {
    clearInterval(speakerTimer);
    speakerTimer = null;
  }
}

// =====================
// NHẬN DẠNG GIỌNG NÓI (Web Speech API)
// =====================

function initSpeechRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const supportEl = document.getElementById("speechSupport");
  if (!SpeechRecognition) {
    speechSupported = false;
    supportEl.textContent =
      "Trình duyệt không hỗ trợ nhận dạng giọng nói Web Speech API. Bạn vẫn có thể ghi âm và tự nhập nội dung.";
    return;
  }
  speechSupported = true;
  supportEl.textContent =
    "Đã bật nhận dạng giọng nói (vi-VN). Khi ghi âm, nội dung sẽ tự xuất hiện.";
  recognition = new SpeechRecognition();
  recognition.lang = "vi-VN";
  recognition.continuous = true;
  recognition.interimResults = false;
  recognition.onresult = (event) => {
    const transcriptDiv = document.getElementById("transcript");
    let finalText = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      if (res.isFinal) {
        finalText += res[0].transcript.trim() + ". ";
      }
    }
    if (finalText) {
      const speakerPrefix = currentSpeaker ? `[${currentSpeaker}] ` : "";
      transcriptDiv.innerText += speakerPrefix + finalText + "\n";
      transcriptDiv.scrollTop = transcriptDiv.scrollHeight;
    }
  };
  recognition.onerror = (event) => {
    console.warn("Speech recognition error:", event.error);
  };
}

// =====================
// GHI ÂM
// =====================

async function startRecording() {
  if (isRecording) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaRecorder = new MediaRecorder(stream);
    audioChunks = [];
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) {
        audioChunks.push(e.data);
      }
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(audioChunks, { type: "audio/webm" });
      console.log("Audio blob size:", blob.size);
      setStatus("Đã dừng ghi âm. Audio đã sẵn sàng nếu cần xử lý thêm.", "saving");
    };
    mediaRecorder.start();
    isRecording = true;
    document.getElementById("startBtn").disabled = true;
    document.getElementById("stopBtn").disabled = false;
    setStatus("Đang ghi âm...", "recording");
    startSpeakerTimer();
    if (speechSupported && recognition) {
      try {
        recognition.start();
      } catch (e) {
        console.warn("Recognition start error:", e);
      }
    }
  } catch (err) {
    console.error(err);
    setStatus("Không truy cập được micro. Vui lòng kiểm tra quyền.", "idle");
  }
}

function stopRecording() {
  if (!isRecording) return;
  isRecording = false;
  if (mediaRecorder && mediaRecorder.state !== "inactive") {
    mediaRecorder.stop();
  }
  if (mediaRecorder && mediaRecorder.stream) {
    mediaRecorder.stream.getTracks().forEach((track) => track.stop());
  }
  document.getElementById("startBtn").disabled = false;
  document.getElementById("stopBtn").disabled = true;
  stopSpeakerTimer();
  if (speechSupported && recognition) {
    try {
      recognition.stop();
    } catch (e) {
      console.warn("Stop recognition error:", e);
    }
  }
  setStatus("Đã kết thúc ghi âm.", "saving");
}

// =====================
// TÓM TẮT NỘI DUNG (ĐƠN GIẢN)
// =====================

function generateSummary() {
  const transcriptDiv = document.getElementById("transcript");
  const rawText = transcriptDiv.innerText.trim();
  const summaryContent = document.getElementById("summaryContent");
  const summaryTitle = document.getElementById("summaryTitle");
  if (!rawText) {
    summaryContent.textContent =
      "Chưa có nội dung cuộc họp. Vui lòng ghi âm hoặc nhập nội dung.";
    return;
  }
  const sentences = rawText
    .split(/[\.\!\?]\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 10);
  const maxSentences = 6;
  const selected = sentences.slice(0, maxSentences);
  const titleInput = document.getElementById("meetingTitle");
  const titleText = titleInput.value.trim() || "Cuộc họp không tiêu đề";
  summaryTitle.textContent = `Tóm tắt: ${titleText}`;
  let summaryText = "";
  selected.forEach((s) => {
    summaryText += `• ${s}.\n`;
  });
  // Thêm thông tin về người nói nhiều nhất
  let topName = "Chưa xác định";
  let topTime = 0;
  Object.entries(speakers).forEach(([name, data]) => {
    if (data.timeMs > topTime) {
      topTime = data.timeMs;
      topName = name;
    }
  });
  if (topTime > 0) {
    summaryText += `\nNgười phát biểu nhiều nhất: ${topName} (${formatTime(topTime)}).\n`;
  }
  summaryContent.textContent = summaryText;
}

// =====================
// XUẤT ẢNH TỪ BẢN TÓM TẮT
// =====================

function exportSummaryImage() {
  const card = document.getElementById("summaryCard");
  if (!card) return;
  html2canvas(card, { backgroundColor: "#fffdf8", scale: 2 }).then((canvas) => {
    const link = document.createElement("a");
    link.download = `tom-tat-cuoc-hop-${Date.now()}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  });
}

// =====================
// KHỞI TẠO & SỰ KIỆN
// =====================

document.addEventListener("DOMContentLoaded", () => {
  // Khởi tạo nhận dạng giọng nói
  initSpeechRecognition();
  // Thêm người tham gia
  document.getElementById("addParticipantBtn").addEventListener("click", () => {
    const input = document.getElementById("participantName");
    const name = input.value.trim();
    if (!name) return;
    addParticipant(name);
    input.value = "";
    input.focus();
  });
  // Xóa người tham gia khi click vào nút x
  document.getElementById("participantsList").addEventListener("click", (event) => {
    const btn = event.target;
    if (btn.tagName.toLowerCase() === "button" && btn.dataset.name) {
      removeParticipant(btn.dataset.name);
    }
  });
  // Chọn người đang nói
  document.getElementById("currentSpeakerSelect").addEventListener("change", (e) => {
    currentSpeaker = e.target.value;
  });
  // Nút bắt đầu ghi âm
  document.getElementById("startBtn").addEventListener("click", startRecording);
  // Nút kết thúc ghi âm
  document.getElementById("stopBtn").addEventListener("click", stopRecording);
  // Nút tạo tóm tắt
  document.getElementById("generateSummaryBtn").addEventListener("click", generateSummary);
  // Nút xuất ảnh bản tóm tắt
  document.getElementById("exportImageBtn").addEventListener("click", exportSummaryImage);
});