import base64
import io
import json
import logging
import threading
import webbrowser
from pathlib import Path

import mediapipe as mp
import numpy as np
import uvicorn

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from PIL import Image, ImageDraw, ImageFont, ImageOps
from ultralytics import YOLO

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except ImportError:
    pass


HOST = "127.0.0.1"
PORT = 8000

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
print("STATIC DIR:", STATIC_DIR.resolve())
print("CSS PATH:", (STATIC_DIR / "css" / "style.css").resolve())
print("CSS EXISTS:", (STATIC_DIR / "css" / "style.css").exists())
MAX_FILE_SIZE = 15 * 1024 * 1024
MIN_FACE_CONFIDENCE = 0.35


MODEL_ALL_PATH = (
    BASE_DIR / "model" / "hasil_all" / "best.pt"
)

REPORT_ALL_PATH = (
    BASE_DIR / "model" / "hasil_all" / "laporan.json"
)

CONFUSION_MATRIX_ALL_PATH = (
    BASE_DIR / "model" / "hasil_all" / "confusion_matrix.png"
)

CONFUSION_MATRIX_NORMALIZED_ALL_PATH = (
    BASE_DIR / "model" / "hasil_all" / "confusion_matrix_normalized.png"
)


MODEL_KELOMPOK_PATH = (
    BASE_DIR / "model" / "hasil_kelompok" / "best.pt"
)

REPORT_KELOMPOK_PATH = (
    BASE_DIR / "model" / "hasil_kelompok" / "laporan.json"
)

CONFUSION_MATRIX_KELOMPOK_PATH = (
    BASE_DIR / "model" / "hasil_kelompok" / "confusion_matrix.png"
)

CONFUSION_MATRIX_NORMALIZED_KELOMPOK_PATH = (
    BASE_DIR / "model" / "hasil_kelompok" / "confusion_matrix_normalized.png"
)


FACE_MODEL_PATH = (
    BASE_DIR / "model" / "blaze_face_short_range.tflite"
)


MODEL_PATHS = {
    "all": MODEL_ALL_PATH,
    "kelompok": MODEL_KELOMPOK_PATH
}

REPORT_PATHS = {
    "all": REPORT_ALL_PATH,
    "kelompok": REPORT_KELOMPOK_PATH
}

CONFUSION_MATRIX_PATHS = {
    "all": CONFUSION_MATRIX_ALL_PATH,
    "kelompok": CONFUSION_MATRIX_KELOMPOK_PATH
}

CONFUSION_MATRIX_NORMALIZED_PATHS = {
    "all": CONFUSION_MATRIX_NORMALIZED_ALL_PATH,
    "kelompok": CONFUSION_MATRIX_NORMALIZED_KELOMPOK_PATH
}


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s"
)

logger = logging.getLogger(__name__)

models = {}
model_locks = {
    nama: threading.Lock()
    for nama in MODEL_PATHS
}

for nama, path_model in MODEL_PATHS.items():

    if not path_model.exists():
        raise FileNotFoundError(
            f"Model YOLO {nama.upper()} tidak ditemukan: {path_model}"
        )

    try:
        models[nama] = YOLO(str(path_model))

        logger.info(
            "Model %s berhasil dimuat: %s",
            nama.upper(),
            path_model
        )

    except Exception as e:
        raise RuntimeError(
            f"Gagal memuat model {nama.upper()}: {e}"
        ) from e


app = FastAPI(
    title="DriverWatch API",
    description=(
        "Perbandingan klasifikasi perilaku pengemudi "
        "menggunakan model YOLO ALL dan KELOMPOK"
    ),
    version="2.0.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"]
)


if not FACE_MODEL_PATH.exists():
    raise FileNotFoundError(
        f"Model MediaPipe tidak ditemukan: {FACE_MODEL_PATH}"
    )

face_options = mp.tasks.vision.FaceDetectorOptions(
    base_options=mp.tasks.BaseOptions(
        model_asset_path=str(FACE_MODEL_PATH)
    ),
    running_mode=mp.tasks.vision.RunningMode.IMAGE,
    min_detection_confidence=MIN_FACE_CONFIDENCE
)

face_detector = (
    mp.tasks.vision.FaceDetector.create_from_options(
        face_options
    )
)

face_detector_lock = threading.Lock()

logger.info("MediaPipe Face Detector berhasil dimuat.")


def deteksi_wajah(image):
    """
    Mendeteksi wajah terbesar.
    Mengembalikan koordinat (x, y, width, height).
    """

    try:
        image_array = np.ascontiguousarray(
            np.asarray(image.convert("RGB"))
        )

        mp_image = mp.Image(
            image_format=mp.ImageFormat.SRGB,
            data=image_array
        )

        with face_detector_lock:
            result = face_detector.detect(mp_image)

        if not result.detections:
            return None

        tinggi, lebar = image_array.shape[:2]

        kandidat = []

        for detection in result.detections:

            if not detection.categories:
                continue

            confidence = float(
                detection.categories[0].score
            )

            if confidence < MIN_FACE_CONFIDENCE:
                continue

            bbox = detection.bounding_box

            x1 = max(0, int(bbox.origin_x))
            y1 = max(0, int(bbox.origin_y))

            x2 = min(
                lebar,
                int(bbox.origin_x + bbox.width)
            )

            y2 = min(
                tinggi,
                int(bbox.origin_y + bbox.height)
            )

            if x2 > x1 and y2 > y1:
                kandidat.append(
                    (x1, y1, x2 - x1, y2 - y1)
                )

        if not kandidat:
            return None

        return max(
            kandidat,
            key=lambda box: box[2] * box[3]
        )

    except Exception:
        logger.exception("Gagal mendeteksi wajah")
        return None


def jalankan_klasifikasi(nama_model, image):
    """
    Menjalankan klasifikasi menggunakan model yang dipilih.
    Menghasilkan prediksi dan confidence seluruh kelas.
    """

    model = models[nama_model]

    with model_locks[nama_model]:
        hasil = model(
            image,
            verbose=False
        )[0]

    if hasil.probs is None:
        raise RuntimeError(
            f"Model {nama_model.upper()} "
            "tidak menghasilkan probabilitas klasifikasi."
        )

    probabilities = hasil.probs.data.tolist()

    confidence = {
        str(model.names[i]): round(
            float(score) * 100,
            2
        )
        for i, score in enumerate(probabilities)
    }

    confidence = dict(
        sorted(
            confidence.items(),
            key=lambda item: item[1],
            reverse=True
        )
    )

    if not confidence:
        raise RuntimeError(
            f"Model {nama_model.upper()} tidak memiliki kelas."
        )

    prediksi = max(
        confidence,
        key=confidence.get
    )

    return {
        "prediksi": prediksi,
        "confidence": confidence,
        "confidence_tertinggi": confidence[prediksi]
    }


def buat_gambar_anotasi(image, prediksi, wajah):
    """
    Membuat gambar anotasi untuk satu model saja.

    Foto ALL hanya menampilkan label ALL.
    Foto KELOMPOK hanya menampilkan label KELOMPOK.
    """

    hasil_image = image.copy().convert("RGB")

    draw = ImageDraw.Draw(hasil_image)

    lebar, tinggi = hasil_image.size

    ketebalan = max(
        2,
        int(min(lebar, tinggi) * 0.006)
    )

    ukuran_font = max(
        14,
        int(min(lebar, tinggi) * 0.03)
    )

    try:
        font = ImageFont.truetype(
            "arial.ttf",
            ukuran_font
        )

    except OSError:
        font = ImageFont.load_default()

    jumlah_wajah = 1 if wajah is not None else 0

    if wajah is not None:

        x, y, w, h = wajah
        draw.rectangle(
            [x, y, x + w, y + h],
            outline=(255, 0, 0),
            width=ketebalan
        )

        label = prediksi.replace(
            "_",
            " "
        ).upper()

        bbox = draw.textbbox(
            (0, 0),
            label,
            font=font
        )

        pad = max(
            4,
            int(ukuran_font * 0.2)
        )

        label_w = (
            bbox[2] - bbox[0] + pad * 2
        )

        label_h = (
            bbox[3] - bbox[1] + pad * 2
        )

        label_x = min(
            x,
            max(0, lebar - label_w)
        )

        label_y = max(
            0,
            y - label_h
        )

        draw.rectangle(
            [
                label_x,
                label_y,
                min(lebar, label_x + label_w),
                min(tinggi, label_y + label_h)
            ],
            fill=(255, 0, 0)
        )

        draw.text(
            (label_x + pad, label_y + pad),
            label,
            fill=(255, 255, 255),
            font=font
        )

    buffer = io.BytesIO()

    hasil_image.save(
        buffer,
        format="JPEG",
        quality=90
    )

    gambar_base64 = base64.b64encode(
        buffer.getvalue()
    ).decode("utf-8")
    return gambar_base64, jumlah_wajah


def prediksi_satu_model(nama_model, image, wajah):
    """
    Menjalankan satu model dan membuat foto anotasi
    khusus untuk model tersebut.
    """

    hasil = jalankan_klasifikasi(
        nama_model,
        image
    )

    gambar_anotasi, jumlah_wajah = (
        buat_gambar_anotasi(
            image,
            hasil["prediksi"],
            wajah
        )
    )

    return {
        "prediksi": hasil["prediksi"],
        "confidence": hasil["confidence"],
        "confidence_tertinggi": hasil["confidence_tertinggi"],
        "gambar_anotasi": gambar_anotasi,
        "jumlah_wajah": jumlah_wajah
    }


def baca_laporan(nama_model):
    """
    Membaca laporan.json berdasarkan nama model.
    """

    path = REPORT_PATHS[nama_model]

    if not path.exists():
        return {
            "tersedia": False,
            "pesan": (
                f"File laporan {nama_model.upper()} "
                "belum tersedia."
            )
        }

    try:
        with path.open(
            "r",
            encoding="utf-8"
        ) as file:
            return json.load(file)

    except (json.JSONDecodeError, OSError):
        logger.exception(
            "Gagal membaca laporan %s",
            nama_model
        )

        return {
            "tersedia": False,
            "pesan": "Laporan tidak dapat dibaca."
        }


@app.get("/api/health")
def health_check():

    return {
        "status": "berjalan",

        "model": {
            nama: path.exists()
            for nama, path in MODEL_PATHS.items()
        },

        "deteksi_wajah": FACE_MODEL_PATH.exists(),

        "face_detector": "MediaPipe Tasks"
    }


@app.post("/api/predict")
@app.post("/predict")
async def predict(file: UploadFile = File(...)):

    if not file.filename:
        raise HTTPException(
            status_code=400,
            detail="Nama file tidak valid."
        )

    if (
        file.content_type
        and not file.content_type.startswith("image/")
    ):
        raise HTTPException(
            status_code=400,
            detail="File yang diunggah harus berupa gambar."
        )

    try:
        file_bytes = await file.read()

        if not file_bytes:
            raise HTTPException(
                status_code=400,
                detail="File gambar kosong."
            )

        if len(file_bytes) > MAX_FILE_SIZE:
            raise HTTPException(
                status_code=413,
                detail="Ukuran gambar maksimal 15 MB."
            )

        image = Image.open(
            io.BytesIO(file_bytes)
        )

        image = ImageOps.exif_transpose(
            image
        ).convert("RGB")

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=400,
            detail="File bukan gambar yang valid."
        )

    try:
        # Deteksi wajah dilakukan satu kali
        wajah = deteksi_wajah(image)

        # Prediksi model ALL
        hasil_all = prediksi_satu_model(
            "all",
            image,
            wajah
        )

        # Prediksi model KELOMPOK
        hasil_kelompok = prediksi_satu_model(
            "kelompok",
            image,
            wajah
        )

        # Mengembalikan dua hasil secara terpisah
        return {
            "all": hasil_all,
            "kelompok": hasil_kelompok
        }

    except Exception as e:

        logger.exception(
            "Proses prediksi dua model gagal"
        )

        raise HTTPException(
            status_code=500,
            detail=f"Gagal memproses gambar: {str(e)}"
        )


@app.get("/api/metrics")
def get_metrics():

    return {
        "all": baca_laporan("all"),
        "kelompok": baca_laporan("kelompok")
    }


@app.get("/api/confusion-matrix/{dataset}")
def get_confusion_matrix(
    dataset: str,
    normalized: bool = False
):

    if dataset not in MODEL_PATHS:
        raise HTTPException(
            status_code=404,
            detail="Dataset tidak dikenal."
        )

    if normalized:
        paths = CONFUSION_MATRIX_NORMALIZED_PATHS
    else:
        paths = CONFUSION_MATRIX_PATHS

    path = paths[dataset]

    if not path.exists():
        raise HTTPException(
            status_code=404,
            detail=f"File confusion matrix tidak ditemukan: {path.name}"
        )

    return FileResponse(
        str(path),
        media_type="image/png",
        filename=path.name
    )


if STATIC_DIR.exists():

    app.mount(
        "/static",
        StaticFiles(directory=str(STATIC_DIR)),
        name="static"
    )


@app.get("/")
def home():

    index_path = STATIC_DIR / "index.html"

    if not index_path.exists():
        return {
            "message": "DriverWatch API berjalan.",
            "docs": "/docs"
        }

    return FileResponse(index_path)


@app.get("/tentang")
def tentang():

    tentang_path = STATIC_DIR / "tentang.html"

    if not tentang_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Halaman tentang tidak ditemukan."
        )

    return FileResponse(tentang_path)


if __name__ == "__main__":

    threading.Timer(
        2.0,
        lambda: webbrowser.open(
            f"http://{HOST}:{PORT}"
        )
    ).start()

    uvicorn.run(
        app,
        host=HOST,
        port=PORT
    )
