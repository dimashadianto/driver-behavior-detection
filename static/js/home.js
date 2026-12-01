(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const fileInput = $("file");
  const drop = $("drop");
  const preview = $("preview");
  const placeholder = $("ph");
  const tombolPrediksi = $("go");
  const tombolReset = $("reset");

  let fileTerpilih = null;
  let urlPreview = null;
  let urlConfusionAktif = "";

  const MAX_SIZE = 15 * 1024 * 1024;

  const kelasInfo = {
    "dengan hp": {
      label: "Dengan HP",
      icon: "📱",
      color: "#f59e0b",
      note: "Pengendara terdeteksi menggunakan handphone."
    },
    "fokus": {
      label: "Fokus",
      icon: "🎯",
      color: "#16a34a",
      note: "Pengendara terdeteksi fokus pada jalan."
    },
    "mengantuk": {
      label: "Mengantuk",
      icon: "😴",
      color: "#a855f7",
      note: "Pengendara terdeteksi mengantuk."
    },
    "merokok": {
      label: "Merokok",
      icon: "🚬",
      color: "#ef4444",
      note: "Pengendara terdeteksi sedang merokok."
    }
  };

  function normalisasiKelas(nama) {
    return String(nama || "")
      .toLowerCase()
      .replaceAll("_", " ")
      .trim();
  }

  function meta(nama) {
    const key = normalisasiKelas(nama);

    return kelasInfo[key] || {
      label: nama,
      icon: "•",
      color: "#64748b",
      note: "Hasil klasifikasi model."
    };
  }

  function persen(nilai, digit = 2) {
    const angka = Number(nilai);
    return Number.isFinite(angka)
      ? `${angka.toFixed(digit)}%`
      : "--";
  }

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    })[char]);
  }

  function tampilkanPreview(file) {
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      alert("File harus berupa gambar.");
      return;
    }

    if (file.size > MAX_SIZE) {
      alert("Ukuran gambar maksimal 15 MB.");
      return;
    }

    fileTerpilih = file;

    if (urlPreview) {
      URL.revokeObjectURL(urlPreview);
    }

    urlPreview = URL.createObjectURL(file);

    preview.src = urlPreview;
    preview.style.display = "block";
    placeholder.style.display = "none";

    tombolPrediksi.disabled = false;

    resetHasilPrediksi();
  }

  drop.addEventListener("click", () => fileInput.click());

  drop.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    tampilkanPreview(file);
  });

  drop.addEventListener("dragover", (event) => {
    event.preventDefault();
    drop.classList.add("dragover");
  });

  drop.addEventListener("dragleave", () => {
    drop.classList.remove("dragover");
  });

  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    drop.classList.remove("dragover");

    const file = event.dataTransfer.files?.[0];
    if (!file) return;

    tampilkanPreview(file);

    try {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      fileInput.files = transfer.files;
    } catch (error) {
      console.warn("Tidak dapat menyinkronkan file input:", error);
    }
  });

  function resetHasilPrediksi() {
    $("hasilGambarAll").innerHTML =
      '<div class="empty">Foto hasil prediksi ALL akan tampil di sini.</div>';
    $("hasilGambarKelompok").innerHTML =
      '<div class="empty">Foto hasil prediksi KELOMPOK akan tampil di sini.</div>';
    $("hasilAll").innerHTML =
      '<div class="empty">Hasil klasifikasi ALL akan tampil di sini.</div>';
    $("hasilKelompok").innerHTML =
      '<div class="empty">Hasil klasifikasi KELOMPOK akan tampil di sini.</div>';
  }

  function resetGambar() {
    fileTerpilih = null;
    fileInput.value = "";

    if (urlPreview) {
      URL.revokeObjectURL(urlPreview);
      urlPreview = null;
    }

    preview.removeAttribute("src");
    preview.style.display = "none";
    placeholder.style.display = "flex";

    tombolPrediksi.disabled = true;

    resetHasilPrediksi();
  }

  tombolReset.addEventListener("click", resetGambar);

  function tampilkanFotoHasil(containerId, gambar, namaModel) {
    const container = $(containerId);

    if (!gambar) {
      container.innerHTML =
        `<div class="empty">Foto hasil ${namaModel} tidak tersedia.</div>`;
      return;
    }

    const sumber = gambar.startsWith("data:image/")
      ? gambar
      : `data:image/jpeg;base64,${gambar}`;

    container.innerHTML = `
            <img
                src="${sumber}"
                alt="Hasil prediksi model ${namaModel}"
                class="prediction-image"
            >
        `;
  }

  function tampilkanKlasifikasi(containerId, data, namaModel) {
    const container = $(containerId);

    if (!data || !data.confidence) {
      container.innerHTML =
        `<div class="empty">Hasil model ${namaModel} tidak tersedia.</div>`;
      return;
    }

    const prediksi = data.prediksi;
    const info = meta(prediksi);
    const confidenceTertinggi =
      Number(data.confidence_tertinggi ?? data.confidence[prediksi] ?? 0);

    let daftarConfidence = "";

    const entries = Object.entries(data.confidence)
      .sort((a, b) => Number(b[1]) - Number(a[1]));

    for (const [namaKelas, nilaiMentah] of entries) {
      const kelas = meta(namaKelas);
      const nilai = Math.max(0, Math.min(100, Number(nilaiMentah) || 0));

      daftarConfidence += `
                <div class="row">
                    <div class="lbl">
                        <span>${kelas.icon} ${escapeHTML(kelas.label)}</span>
                        <span>${persen(nilai)}</span>
                    </div>
                    <div class="bar">
                        <span style="width:${nilai}%;background:${kelas.color}"></span>
                    </div>
                </div>
            `;
    }

    const teksRingkasan = [
      `Model: ${namaModel}`,
      ...entries.map(([nama, nilai]) =>
        `${meta(nama).label}: ${persen(Number(nilai))}`
      ),
      `Prediksi: ${info.label}`
    ].join("\n");

    container.innerHTML = `
            <div class="top">
                <div class="ring"
                     style="background:conic-gradient(${info.color} ${confidenceTertinggi}%,var(--line) 0)">
                    <b>${persen(confidenceTertinggi, 1)}</b>
                </div>
                <div>
                    <span class="pill" style="background:${info.color}">
                        Hasil prediksi
                    </span>
                    <h3>${info.icon} ${escapeHTML(info.label)}</h3>
                    <p class="muted">${escapeHTML(info.note)}</p>
                </div>
            </div>

            <div class="confidence-list">
                ${daftarConfidence}
            </div>

            <pre>${escapeHTML(teksRingkasan)}</pre>

            <button class="btn ghost sm salin-hasil">
                ▣ Salin hasil ${namaModel}
            </button>
        `;

    container.querySelector(".salin-hasil")
      .addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(teksRingkasan);
          alert(`Hasil model ${namaModel} berhasil disalin.`);
        } catch {
          alert("Tidak dapat menyalin hasil.");
        }
      });
  }

  tombolPrediksi.addEventListener("click", async () => {
    if (!fileTerpilih) {
      alert("Silakan pilih gambar terlebih dahulu.");
      return;
    }

    tombolPrediksi.disabled = true;
    tombolPrediksi.textContent = "Memproses...";

    $("hasilGambarAll").innerHTML = '<div class="empty">Sedang memproses model ALL...</div>';
    $("hasilGambarKelompok").innerHTML = '<div class="empty">Sedang memproses model KELOMPOK...</div>';
    $("hasilAll").innerHTML = '<div class="empty">Sedang melakukan klasifikasi...</div>';
    $("hasilKelompok").innerHTML = '<div class="empty">Sedang melakukan klasifikasi...</div>';

    const formData = new FormData();
    formData.append("file", fileTerpilih);

    try {
      const response = await fetch("/api/predict", {
        method: "POST",
        body: formData
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Prediksi gagal dilakukan.");
      }

      if (!data.all || !data.kelompok) {
        throw new Error("Respons API tidak berisi hasil kedua model.");
      }

      tampilkanFotoHasil("hasilGambarAll", data.all.gambar_anotasi, "ALL");
      tampilkanFotoHasil("hasilGambarKelompok", data.kelompok.gambar_anotasi, "KELOMPOK");
      tampilkanKlasifikasi("hasilAll", data.all, "ALL");
      tampilkanKlasifikasi("hasilKelompok", data.kelompok, "KELOMPOK");

    } catch (error) {
      console.error("Kesalahan prediksi:", error);

      const pesan = escapeHTML(error.message);

      $("hasilGambarAll").innerHTML = `<div class="empty">Gagal memproses: ${pesan}</div>`;
      $("hasilGambarKelompok").innerHTML = `<div class="empty">Gagal memproses: ${pesan}</div>`;
      $("hasilAll").innerHTML = `<div class="empty">Prediksi ALL gagal: ${pesan}</div>`;
      $("hasilKelompok").innerHTML = `<div class="empty">Prediksi KELOMPOK gagal: ${pesan}</div>`;

    } finally {
      tombolPrediksi.disabled = false;
      tombolPrediksi.textContent = "Prediksi";
    }
  });


  function buatConfusionMatrix(laporan) {
    const kelas = laporan.kelas || [];
    const matriks = laporan.matriks || [];

    if (!kelas.length || !matriks.length) {
      return '<div class="empty">Confusion matrix belum tersedia.</div>';
    }

    let html = `
            <div class="scroll">
                <table class="cm">
                    <thead>
                        <tr>
                            <th>Aktual / Prediksi</th>
                            ${kelas.map(n => `<th>${escapeHTML(meta(n).label)}</th>`).join("")}
                        </tr>
                    </thead>
                    <tbody>
        `;

    matriks.forEach((baris, i) => {
      const total = baris.reduce((sum, value) => sum + Number(value), 0) || 1;

      html += `<tr><th>${escapeHTML(meta(kelas[i]).label)}</th>`;

      baris.forEach((nilai, j) => {
        const intensitas = Math.min(0.9, 0.15 + (Number(nilai) / total) * 0.75);
        const warna = i === j
          ? `rgba(22, 163, 74, ${intensitas})`
          : `rgba(220, 38, 38, ${intensitas})`;

        html += `<td style="background:${warna}">${nilai}</td>`;
      });

      html += "</tr>";
    });

    html += "</tbody></table></div>";
    return html;
  }

  function buatLaporanPerKelas(laporan) {
    const kelas = laporan.kelas || [];
    const perKelas = laporan.per_kelas || {};

    if (!kelas.length) {
      return '<div class="empty">Laporan per kelas belum tersedia.</div>';
    }

    let html = `
            <div class="scroll">
                <table class="rep">
                    <thead>
                        <tr>
                            <th>Kelas</th>
                            <th>Precision</th>
                            <th>Recall</th>
                            <th>F1-score</th>
                            <th>Jumlah</th>
                        </tr>
                    </thead>
                    <tbody>
        `;

    kelas.forEach(nama => {
      const item = perKelas[nama] || {};

      html += `
                <tr>
                    <td>${meta(nama).icon} ${escapeHTML(meta(nama).label)}</td>
                    <td>${persen(Number(item.precision || 0) * 100)}</td>
                    <td>${persen(Number(item.recall || 0) * 100)}</td>
                    <td>${persen(Number(item["f1-score"] || 0) * 100)}</td>
                    <td>${Number(item.support || 0)}</td>
                </tr>
            `;
    });

    html += "</tbody></table></div>";
    return html;
  }

  function bukaConfusionMatrix(judul, url) {
    const modal = $("modal");
    const gambar = $("cmImg");
    const pesanError = $("cmErr");

    $("cmTitle").textContent = judul;
    pesanError.hidden = true;
    gambar.style.display = "block";
    gambar.src = url;

    gambar.onerror = () => {
      gambar.style.display = "none";
      pesanError.hidden = false;
    };

    if (typeof modal.showModal === "function") {
      modal.showModal();
    } else {
      window.open(url, "_blank");
    }
  }

  function renderEvaluasiModel(namaModel, laporan) {
    if (!laporan || laporan.tersedia === false || !laporan.kelas) {
      return `
                <div class="card evaluation-model">
                    <h3>Evaluasi Model ${namaModel}</h3>
                    <div class="empty">
                        ${escapeHTML(laporan?.pesan || "Laporan evaluasi tidak tersedia.")}
                    </div>
                </div>
            `;
    }

    const akurasi = Number(laporan.akurasi || 0) * 100;
    const macroF1 = Number(laporan.macro_f1 || 0) * 100;
    const jumlahTest = Number(laporan.jumlah_test || 0);

    const cmUrl = `/api/confusion-matrix/${namaModel.toLowerCase()}`;
    const cmNormUrl = `${cmUrl}?normalized=true`;

    return `
            <div class="card evaluation-model">
                <h3>Evaluasi Model ${namaModel}</h3>

                <div class="stats">
                    <div class="stat">
                        <b>${persen(akurasi)}</b>
                        <span>Akurasi</span>
                    </div>
                    <div class="stat">
                        <b>${persen(macroF1)}</b>
                        <span>Macro F1-score</span>
                    </div>
                    <div class="stat">
                        <b>${jumlahTest}</b>
                        <span>Gambar data test</span>
                    </div>
                </div>

                <div class="evaluation-grid">
                    <div class="card">
                        <h4>Confusion Matrix</h4>
                        ${buatConfusionMatrix(laporan)}
                        <button class="btn ghost sm"
                            data-cm-title="Confusion Matrix ${namaModel}"
                            data-cm-url="${cmUrl}">
                            Buka gambar
                        </button>
                    </div>

                    <div class="card">
                        <h4>Confusion Matrix Normalized</h4>
                        <img class="evaluation-matrix-image"
                            src="${cmNormUrl}"
                            alt="Confusion Matrix Normalized ${namaModel}"
                            onerror="this.style.display='none'">
                        <button class="btn ghost sm"
                            data-cm-title="Confusion Matrix Normalized ${namaModel}"
                            data-cm-url="${cmNormUrl}">
                            Buka gambar
                        </button>
                    </div>
                </div>

                <div class="card report-card">
                    <h4>Laporan per kelas — ${namaModel}</h4>
                    ${buatLaporanPerKelas(laporan)}
                </div>

                <img
                    src="${cmUrl}"
                    alt="Confusion Matrix ${namaModel}"
                    class="evaluation-matrix-image"
                    onerror="this.style.display='none'"
                >
            </div>
        `;
  }

  async function muatEvaluasi() {
    const box = $("evalBox");

    try {
      const response = await fetch("/api/metrics", {
        cache: "no-store"
      });

      if (!response.ok) {
        throw new Error("Gagal mengambil data evaluasi.");
      }

      const data = await response.json();

      if (data.all?.akurasi !== undefined) {
        $("statAll").textContent =
          persen(Number(data.all.akurasi) * 100, 2);
      }

      if (data.kelompok?.akurasi !== undefined) {
        $("statKelompok").textContent =
          persen(Number(data.kelompok.akurasi) * 100, 2);
      }

      box.innerHTML = `
                <div class="evaluation-results">
                    ${renderEvaluasiModel("ALL", data.all)}
                    ${renderEvaluasiModel("KELOMPOK", data.kelompok)}
                </div>
            `;

      box.querySelectorAll("[data-cm-url]").forEach(button => {
        button.addEventListener("click", () => {
          bukaConfusionMatrix(
            button.dataset.cmTitle,
            button.dataset.cmUrl
          );
        });
      });

    } catch (error) {
      console.error("Gagal memuat evaluasi:", error);
      box.innerHTML = `
                <div class="empty">
                    Evaluasi gagal dimuat: ${escapeHTML(error.message)}
                </div>
            `;
    }
  }

  $("tutup").addEventListener("click", () => {
    $("modal").close();
  });

  $("modal").addEventListener("click", (event) => {
    if (event.target === $("modal")) {
      $("modal").close();
    }
  });

  resetGambar();
  muatEvaluasi();

})();
