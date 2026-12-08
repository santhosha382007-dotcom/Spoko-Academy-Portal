import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Save, Upload, Plus, Trash2, X, Loader, Image as ImageIcon, Check } from 'lucide-react';
import { api } from '../../services/api';
import { pdfjs } from '../../utils/pdfWorkerSetup';
import { parseQuestionsFromText } from '../../utils/questionParser';
import mammoth from 'mammoth';
import ImageCropper from '../../components/ImageCropper';

const CreateExam = () => {
    const navigate = useNavigate();
    const [step, setStep] = useState(1);
    const [examData, setExamData] = useState({
        title: '',
        duration: 60,
        department: 'Generic',
        departments: ['Generic'],
        batch: 'All',
        category: 'Assessment',
        max_attempts: 3,
        max_security_violations: 3,
        description: '',
        questions: [] // Will store full question objects now
    });

    const [departments, setDepartments] = useState([]);

    useEffect(() => {
        api.getDepartments().then(setDepartments).catch(() => {});
    }, []);

    // Upload/Form States
    const [isProcessing, setIsProcessing] = useState(false);
    const [showForm, setShowForm] = useState(false);
    const [newQuestion, setNewQuestion] = useState({
        text: '',
        options: ['', '', '', ''],
        correctAnswer: 0,
        type: 'MCQ',
        image: null,
        subject: 'General'
    });

    // Smart Document (PDF/DOCX) Question Separation & Review Modal States
    const [docQuestionsToReview, setDocQuestionsToReview] = useState([]);
    const [showDocReviewModal, setShowDocReviewModal] = useState(false);
    const [docFileName, setDocFileName] = useState('');

    const [imageToCrop, setImageToCrop] = useState(null);

    const handleFileUpload = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        setIsProcessing(true);
        const fileName = file.name;

        try {
            let text = "";
            if (file.type === "application/pdf" || fileName.toLowerCase().endsWith('.pdf')) {
                const arrayBuffer = await file.arrayBuffer();
                const pdf = await pdfjs.getDocument({ data: arrayBuffer }).promise;
                let fullText = "";
                for (let i = 1; i <= pdf.numPages; i++) {
                    const page = await pdf.getPage(i);
                    const content = await page.getTextContent();
                    fullText += content.items.map(item => item.str).join(" ") + "\n";
                }
                text = fullText;
            } else if (
                file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
                fileName.toLowerCase().endsWith('.docx')
            ) {
                const arrayBuffer = await file.arrayBuffer();
                const result = await mammoth.extractRawText({ arrayBuffer });
                text = result.value;
            } else {
                throw new Error("Unsupported file type. Please upload a PDF or DOCX document.");
            }

            const parsed = parseQuestionsFromText(text);
            if (!parsed || parsed.length === 0) {
                alert(`No readable questions could be parsed from "${fileName}". Please ensure the file contains numbered questions and choices.`);
                return;
            }

            setDocFileName(fileName);
            setDocQuestionsToReview(parsed);
            setShowDocReviewModal(true);
        } catch (err) {
            console.error("Extraction Error:", err);
            alert("Failed to process document: " + (err.message || err));
        } finally {
            setIsProcessing(false);
            e.target.value = '';
        }
    };

    const handleUpdateReviewQuestion = (index, field, value) => {
        setDocQuestionsToReview(prev => {
            const next = [...prev];
            next[index] = { ...next[index], [field]: value };
            return next;
        });
    };

    const handleUpdateReviewOption = (qIndex, optIndex, value) => {
        setDocQuestionsToReview(prev => {
            const next = [...prev];
            const updatedOpts = [...next[qIndex].options];
            updatedOpts[optIndex] = value;
            next[qIndex] = { ...next[qIndex], options: updatedOpts };
            return next;
        });
    };

    const handleDeleteReviewQuestion = (index) => {
        setDocQuestionsToReview(prev => prev.filter((_, i) => i !== index));
    };

    const handleImportReviewedQuestions = () => {
        if (docQuestionsToReview.length === 0) {
            alert('No questions to import.');
            return;
        }

        const formatted = docQuestionsToReview.map((q, idx) => ({
            id: q.id || (Date.now() + idx),
            text: q.text.trim() || `Question ${idx + 1}`,
            options: (q.options && q.options.length >= 2) ? q.options.slice(0, 4) : ['Option A', 'Option B', 'Option C', 'Option D'],
            correctAnswer: (typeof q.correctAnswer === 'number' && q.correctAnswer >= 0 && q.correctAnswer <= 3) ? q.correctAnswer : 0,
            type: 'MCQ',
            marks: q.marks || 1,
            subject: 'General'
        }));

        setExamData(prev => ({
            ...prev,
            questions: [...prev.questions, ...formatted]
        }));

        setShowDocReviewModal(false);
        setDocQuestionsToReview([]);
        alert(`Successfully imported ${formatted.length} verified questions from "${docFileName}"!`);
    };

    const handleAddManual = (e) => {
        e.preventDefault();
        const q = { ...newQuestion, id: Date.now() };
        setExamData(prev => ({
            ...prev,
            questions: [...prev.questions, q]
        }));
        setShowForm(false);
        setNewQuestion({ text: '', options: ['', '', '', ''], correctAnswer: 0, type: 'MCQ', image: null, subject: 'General' });
    };

    const handleSingleImageUpload = (e) => {
        const file = e.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (e) => {
                setImageToCrop(e.target.result);
            };
            reader.readAsDataURL(file);
        }
        e.target.value = '';
    };

    const onCropComplete = (croppedImageBase64) => {
        setNewQuestion(prev => {
            const isEmptyOptions = prev.options.every(opt => opt.trim() === '');
            return {
                ...prev,
                image: croppedImageBase64,
                options: isEmptyOptions ? ['A', 'B', 'C', 'D'] : prev.options
            };
        });
        setImageToCrop(null);
    };

    const handleDeleteQuestion = (id) => {
        setExamData(prev => ({
            ...prev,
            questions: prev.questions.filter(q => q.id !== id)
        }));
    };

    const handleSave = async () => {
        if (!confirm('Are you sure you want to publish this exam? This will make it visible to students.')) return;

        const selectedDepts = Array.isArray(examData.departments) && examData.departments.length > 0
            ? examData.departments
            : [examData.department || 'Generic'];

        const newExam = {
            id: Date.now(),
            ...examData,
            departments: selectedDepts,
            department: selectedDepts.join(', '),
            batch: examData.batch || 'All',
            status: 'Active',
            createdAt: new Date().toISOString()
        };

        try {
            await api.createExam(newExam);
            await api.createAuditLog({
                eventType: 'EXAM_CREATED',
                performedBy: 'Administrator',
                details: `Admin created assessment "${newExam.title}" (${newExam.questions.length} questions) for department(s): ${newExam.department} | Batch: ${newExam.batch}.`
            });
            alert('Exam Created Successfully!');
            navigate('/');
        } catch (e) {
            console.error(e);
            alert('Failed to save exam. Ensure server is running.');
        }
    };

    const handleOptionChange = (index, value) => {
        const newOptions = [...newQuestion.options];
        newOptions[index] = value;
        setNewQuestion({ ...newQuestion, options: newOptions });
    };

    return (
        <div className="container" style={{ paddingTop: '2rem', paddingBottom: '4rem' }}>
            <div style={{ marginBottom: '2rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                <Link to="/" className="btn-icon" style={{ background: 'white', border: '1px solid var(--color-border)' }}>
                    <ArrowLeft size={20} />
                </Link>
                <h1>Create New Exam</h1>
            </div>

            <div className="card glass-panel animate-fade-in">
                {step === 1 && (
                    <div className="step-content">
                        <h2>Step 1: Exam Details</h2>
                        <div className="form-group">
                            <label>Category</label>
                            <select
                                className="input-field"
                                value={examData.category}
                                onChange={(e) => setExamData({ ...examData, category: e.target.value })}
                            >
                                <option value="Mock Test">Mock Test</option>
                                <option value="Assessment">Assessment</option>
                            </select>
                        </div>
                        <div className="form-group">
                            <label>Target Audience (Select Multiple Departments)</label>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', padding: '0.75rem', borderRadius: '10px', border: '1px solid var(--color-border)', background: '#f8fafc' }}>
                                <button
                                    type="button"
                                    onClick={() => setExamData({ ...examData, departments: ['Generic'], department: 'Generic' })}
                                    style={{
                                        padding: '0.45rem 0.9rem',
                                        borderRadius: '99px',
                                        border: (examData.departments || []).includes('Generic') ? '1.5px solid #4f46e5' : '1.5px solid #cbd5e1',
                                        background: (examData.departments || []).includes('Generic') ? '#4f46e5' : '#fff',
                                        color: (examData.departments || []).includes('Generic') ? '#fff' : '#334155',
                                        fontWeight: 700,
                                        fontSize: '0.82rem',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '5px'
                                    }}
                                >
                                    {(examData.departments || []).includes('Generic') && <Check size={14} />}
                                    Generic / All
                                </button>
                                {departments.map(d => {
                                    const isSelected = (examData.departments || []).includes(d.name);
                                    return (
                                        <button
                                            key={d.id}
                                            type="button"
                                            onClick={() => {
                                                const current = (examData.departments || []).filter(x => x !== 'Generic');
                                                const next = isSelected
                                                    ? current.filter(x => x !== d.name)
                                                    : [...current, d.name];
                                                const finalDepts = next.length > 0 ? next : ['Generic'];
                                                setExamData({
                                                    ...examData,
                                                    departments: finalDepts,
                                                    department: finalDepts.join(', ')
                                                });
                                            }}
                                            style={{
                                                padding: '0.45rem 0.9rem',
                                                borderRadius: '99px',
                                                border: isSelected ? '1.5px solid #7c3aed' : '1.5px solid #cbd5e1',
                                                background: isSelected ? '#7c3aed' : '#fff',
                                                color: isSelected ? '#fff' : '#334155',
                                                fontWeight: 700,
                                                fontSize: '0.82rem',
                                                cursor: 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px'
                                            }}
                                        >
                                            {isSelected && <Check size={14} />}
                                            {d.name}
                                        </button>
                                    );
                                })}
                            </div>
                            <small style={{ color: '#64748b', display: 'block', marginTop: '0.35rem' }}>
                                Publishing to: <strong>{(examData.departments || ['Generic']).join(', ')}</strong>
                            </small>
                        </div>

                        <div className="form-group">
                            <label>Exam Batch (Batch A / Batch B)</label>
                            <select
                                className="input-field"
                                value={examData.batch || 'All'}
                                onChange={(e) => setExamData({ ...examData, batch: e.target.value })}
                            >
                                <option value="All">All Batches (Batch A & Batch B)</option>
                                <option value="Batch A">Batch A</option>
                                <option value="Batch B">Batch B</option>
                            </select>
                            <small style={{ color: '#64748b' }}>Separate a department into Batch A and Batch B exam-taking teams based on student profile batch</small>
                        </div>
                        <div className="form-group">
                            <label>Exam Title *</label>
                            <input
                                type="text"
                                className="input-field"
                                placeholder="e.g. Cyber Security Fundamentals"
                                value={examData.title}
                                onChange={(e) => setExamData({ ...examData, title: e.target.value })}
                            />
                        </div>

                        <div className="exam-meta-grid">
                            <div className="form-group">
                                <label>Duration (minutes) *</label>
                                <input
                                    type="number"
                                    min="1"
                                    max="300"
                                    className="input-field"
                                    value={examData.duration}
                                    onChange={(e) => setExamData({ ...examData, duration: parseInt(e.target.value) || 1 })}
                                />
                            </div>

                            <div className="form-group">
                                <label>Allowed Attempts Limit *</label>
                                <input
                                    type="number"
                                    min="1"
                                    max="10"
                                    className="input-field"
                                    value={examData.max_attempts}
                                    onChange={(e) => setExamData({ ...examData, max_attempts: parseInt(e.target.value) || 1 })}
                                />
                                <small style={{ color: '#64748b' }}>Default: 3 attempts</small>
                            </div>

                            <div className="form-group">
                                <label>Max Violations Allowed *</label>
                                <input
                                    type="number"
                                    min="1"
                                    max="10"
                                    className="input-field"
                                    value={examData.max_security_violations}
                                    onChange={(e) => setExamData({ ...examData, max_security_violations: parseInt(e.target.value) || 1 })}
                                />
                                <small style={{ color: '#64748b' }}>Exceeding submits exam</small>
                            </div>
                        </div>

                        <div className="form-group" style={{ marginTop: '0.5rem' }}>
                            <label>Assessment Description & Instructions (Optional)</label>
                            <textarea
                                className="input-field"
                                rows="3"
                                placeholder="Instructions visible to student before starting (e.g. Complete all questions, full-screen required)..."
                                value={examData.description}
                                onChange={(e) => setExamData({ ...examData, description: e.target.value })}
                                style={{ width: '100%', resize: 'vertical' }}
                            />
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '2rem' }}>
                            <button
                                className="btn btn-primary"
                                onClick={() => setStep(2)}
                                disabled={!examData.title}
                            >
                                Next: Add Questions
                            </button>
                        </div>
                    </div>
                )}

                {step === 2 && (
                    <div className="step-content animate-fade-in">
                        <div className="step-2-header">
                            <h2>Step 2: Add Questions</h2>
                            <div className="step-2-buttons">
                                <div style={{ position: 'relative', flex: 1 }}>
                                    <input
                                        type="file"
                                        id="exam-doc-upload"
                                        style={{ display: 'none' }}
                                        accept=".pdf,.doc,.docx"
                                        onChange={handleFileUpload}
                                    />
                                    <label htmlFor="exam-doc-upload" className={`btn btn-outline ${isProcessing ? 'disabled' : ''}`} style={{ cursor: 'pointer', fontSize: '0.9rem', padding: '0.6rem 1rem', width: '100%', justifyContent: 'center', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        {isProcessing ? <Loader className="spin" size={16} /> : <Upload size={16} />}
                                        {isProcessing ? ' Analyzing...' : ' Upload Doc'}
                                    </label>
                                </div>
                                <button className="btn btn-outline" onClick={() => setShowForm(true)} style={{ fontSize: '0.9rem', padding: '0.6rem 1rem', flex: 1, justifyContent: 'center', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <Plus size={16} /> Add Manual
                                </button>
                            </div>
                        </div>

                        {/* Questions List */}
                        <div className="questions-selection-list">
                            {examData.questions.length === 0 ? (
                                <div style={{ padding: '3rem 1.5rem', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                    <p style={{ fontWeight: 600, fontSize: '1rem', marginBottom: '0.5rem' }}>No questions added yet.</p>
                                    <p style={{ fontSize: '0.88rem' }}>Upload a document or tap "Add Manual" above to populate questions for this assessment.</p>
                                </div>
                            ) : examData.questions.map((q, idx) => (
                                <div key={q.id} className="question-item icon-hover-container">
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <div style={{ fontWeight: 600, marginBottom: '0.25rem', wordBreak: 'break-word' }}>
                                            <span className="badge" style={{ marginRight: '0.5rem', fontSize: '0.75rem' }}>Q{idx + 1}</span>
                                            {q.text}
                                        </div>
                                        {q.image && (
                                            <img src={q.image} alt="Question" style={{ maxHeight: '60px', borderRadius: '4px', display: 'block', margin: '0.25rem 0' }} />
                                        )}
                                        <div className="text-muted" style={{ fontSize: '0.85rem', wordBreak: 'break-word' }}>
                                            {(!q.type || q.type === 'MCQ') ? 
                                                `Options: ${q.options.join(', ')} (Ans: ${q.options[q.correctAnswer]})`
                                                : 
                                                `Short Answer (Ans: ${q.correctAnswer})`
                                            }
                                        </div>
                                    </div>
                                    <button onClick={() => handleDeleteQuestion(q.id)} className="btn-icon-sm text-danger" style={{ flexShrink: 0 }}>
                                        <Trash2 size={18} />
                                    </button>
                                </div>
                            ))}
                        </div>

                        <div className="step-nav-footer">
                            <button className="btn btn-outline" onClick={() => setStep(1)}>Back</button>
                            <button
                                className="btn btn-primary"
                                onClick={handleSave}
                                disabled={examData.questions.length === 0}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                            >
                                <Save size={18} /> Publish Exam ({examData.questions.length} Qs)
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* Manual Add Modal */}
            {showForm && (
                <div className="modal-overlay">
                    <div className="modal-content glass-panel animate-fade-in" style={{ maxWidth: '600px', maxHeight: '90vh', overflowY: 'auto' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                            <h2>Add Single Question</h2>
                            <button type="button" onClick={() => setShowForm(false)} className="btn-icon"><X size={20} /></button>
                        </div>
                        <form onSubmit={handleAddManual}>
                            {imageToCrop && (
                                <ImageCropper 
                                    imageSrc={imageToCrop} 
                                    onComplete={onCropComplete} 
                                    onCancel={() => setImageToCrop(null)} 
                                />
                            )}

                            <div className="form-group" style={{ marginBottom: '1rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <label>Question Text</label>
                                    <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer', padding: '0.25rem 0.75rem' }}>
                                        <ImageIcon size={14} style={{ marginRight: '0.25rem' }} /> Insert Image (PNG/JPG)
                                        <input type="file" accept="image/png, image/jpeg" style={{ display: 'none' }} onChange={handleSingleImageUpload} />
                                    </label>
                                </div>
                                <textarea
                                    className="input-field"
                                    rows="2"
                                    required={!newQuestion.image}
                                    value={newQuestion.text}
                                    onChange={(e) => setNewQuestion({ ...newQuestion, text: e.target.value })}
                                    placeholder={newQuestion.image ? "Optional if image is provided" : ""}
                                ></textarea>
                            </div>

                            {newQuestion.image && (
                                <div style={{ marginBottom: '1rem', position: 'relative', display: 'inline-block' }}>
                                    <img src={newQuestion.image} alt="Question Attachment" style={{ maxHeight: '150px', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)' }} />
                                    <button type="button" onClick={() => setNewQuestion({...newQuestion, image: null})} className="btn-icon-sm" style={{ position: 'absolute', top: '-10px', right: '-10px', background: 'white', border: '1px solid #ddd', color: 'red' }}><X size={14}/></button>
                                </div>
                            )}

                            <div className="form-group" style={{ marginBottom: '1rem' }}>
                                <label>Question Type</label>
                                <select
                                    className="input-field"
                                    value={newQuestion.type || 'MCQ'}
                                    onChange={(e) => setNewQuestion({ ...newQuestion, type: e.target.value })}
                                >
                                    <option value="MCQ">Multiple Choice</option>
                                    <option value="ShortAnswer">Short Answer</option>
                                </select>
                            </div>

                            {(!newQuestion.type || newQuestion.type === 'MCQ') ? (
                                <div className="form-group" style={{ marginBottom: '1.5rem' }}>
                                    <label>Options (Select correct radio)</label>
                                    {newQuestion.options.map((opt, idx) => (
                                        <div key={idx} style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem', alignItems: 'center' }}>
                                            <input type="radio" name="correct" required checked={newQuestion.correctAnswer === idx} onChange={() => setNewQuestion({ ...newQuestion, correctAnswer: idx })} />
                                            <input
                                                type="text"
                                                className="input-field"
                                                style={{ margin: 0, padding: '0.5rem' }}
                                                placeholder={`Option ${idx + 1}`}
                                                value={opt}
                                                onChange={(e) => handleOptionChange(idx, e.target.value)}
                                                required={(!newQuestion.type || newQuestion.type === 'MCQ')}
                                            />
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="form-group" style={{ marginBottom: '1.5rem' }}>
                                    <label>Correct Answer (Exact match required)</label>
                                    <input
                                        type="text"
                                        className="input-field"
                                        placeholder="e.g. 42 or Paris"
                                        required
                                        value={typeof newQuestion.correctAnswer === 'string' ? newQuestion.correctAnswer : ''}
                                        onChange={(e) => setNewQuestion({ ...newQuestion, correctAnswer: e.target.value })}
                                    />
                                </div>
                            )}

                            <button type="submit" className="btn btn-primary full-width">Add to Exam</button>
                        </form>
                    </div>
                </div>
            )}

            {/* Smart Document Review & Answer Selector Modal */}
            {showDocReviewModal && (
                <div className="modal-overlay">
                    <div className="modal-content glass-panel animate-fade-in doc-review-modal" style={{ maxWidth: '850px', maxHeight: '92vh', display: 'flex', flexDirection: 'column', padding: '1.5rem', overflow: 'hidden' }}>
                        {/* Modal Header */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid var(--color-border)', paddingBottom: '1rem', marginBottom: '1rem', flexShrink: 0 }}>
                            <div>
                                <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: 'var(--color-text)' }}>
                                    Review & Choose Correct Answers
                                </h2>
                                <p style={{ margin: '0.35rem 0 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                                    File: <strong style={{ color: '#0f172a' }}>{docFileName}</strong> &bull; Detected: <strong style={{ color: '#0284c7' }}>{docQuestionsToReview.length} Questions</strong>
                                </p>
                                <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.8rem', color: '#059669', fontWeight: 600 }}>
                                    ✓ Tap the radio button next to each option (A, B, C, D) to choose the correct answer before adding to the exam.
                                </p>
                            </div>
                            <button type="button" onClick={() => setShowDocReviewModal(false)} className="btn-icon">
                                <X size={20} />
                            </button>
                        </div>

                        {/* Questions Scrollable List */}
                        <div style={{ flex: 1, overflowY: 'auto', paddingRight: '0.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                            {docQuestionsToReview.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '2rem', color: '#64748b' }}>
                                    All questions were removed.
                                </div>
                            ) : docQuestionsToReview.map((q, qIdx) => {
                                const autoAnswerBadge = q.hasAutoAnswer ? (
                                    <span style={{ fontSize: '0.75rem', fontWeight: 700, background: '#dcfce7', color: '#15803d', padding: '2px 8px', borderRadius: '6px' }}>
                                        ✓ Auto-detected Key
                                    </span>
                                ) : null;

                                return (
                                    <div key={q.id || qIdx} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '1rem' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                <span style={{ fontWeight: 800, fontSize: '0.85rem', background: '#0284c7', color: 'white', padding: '2px 8px', borderRadius: '6px' }}>
                                                    Q{qIdx + 1}
                                                </span>
                                                {autoAnswerBadge}
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => handleDeleteReviewQuestion(qIdx)}
                                                className="btn-icon-sm"
                                                style={{ color: '#ef4444', background: '#fee2e2' }}
                                                title="Remove this question"
                                            >
                                                <Trash2 size={15} />
                                            </button>
                                        </div>

                                        {/* Question Text */}
                                        <div style={{ marginBottom: '0.75rem' }}>
                                            <textarea
                                                className="input-field"
                                                rows="2"
                                                value={q.text}
                                                onChange={(e) => handleUpdateReviewQuestion(qIdx, 'text', e.target.value)}
                                                style={{ margin: 0, fontSize: '0.9rem', width: '100%', background: 'white' }}
                                            />
                                        </div>

                                        {/* Options with Radio Selection */}
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.5rem' }}>
                                            {q.options.map((opt, optIdx) => {
                                                const optLetter = String.fromCharCode(65 + optIdx);
                                                const isCorrect = Number(q.correctAnswer) === optIdx;

                                                return (
                                                    <div
                                                        key={optIdx}
                                                        onClick={() => handleUpdateReviewQuestion(qIdx, 'correctAnswer', optIdx)}
                                                        style={{
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: '0.5rem',
                                                            padding: '0.5rem 0.75rem',
                                                            borderRadius: '8px',
                                                            border: isCorrect ? '2px solid #10b981' : '1px solid #cbd5e1',
                                                            background: isCorrect ? '#ecfdf5' : 'white',
                                                            cursor: 'pointer',
                                                            transition: 'all 0.15s ease'
                                                        }}
                                                    >
                                                        <input
                                                            type="radio"
                                                            name={`review_correct_${q.id || qIdx}`}
                                                            checked={isCorrect}
                                                            onChange={() => handleUpdateReviewQuestion(qIdx, 'correctAnswer', optIdx)}
                                                            style={{ cursor: 'pointer', accentColor: '#10b981' }}
                                                        />
                                                        <span style={{ fontWeight: 800, fontSize: '0.85rem', color: isCorrect ? '#047857' : '#64748b' }}>
                                                            {optLetter})
                                                        </span>
                                                        <input
                                                            type="text"
                                                            value={opt}
                                                            onClick={(e) => e.stopPropagation()}
                                                            onChange={(e) => handleUpdateReviewOption(qIdx, optIdx, e.target.value)}
                                                            style={{ flex: 1, border: 'none', background: 'transparent', outline: 'none', fontSize: '0.85rem', fontWeight: 500 }}
                                                        />
                                                        {isCorrect && (
                                                            <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#047857', background: '#d1fae5', padding: '1px 6px', borderRadius: '4px' }}>
                                                                Correct
                                                            </span>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        {/* Modal Footer */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--color-border)', paddingTop: '1rem', marginTop: '1rem', flexShrink: 0, flexWrap: 'wrap', gap: '0.75rem' }}>
                            <button
                                type="button"
                                className="btn btn-outline"
                                onClick={() => setShowDocReviewModal(false)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={handleImportReviewedQuestions}
                                disabled={docQuestionsToReview.length === 0}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 700, background: '#0284c7' }}
                            >
                                <Check size={18} /> Import All Verified Questions ({docQuestionsToReview.length})
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <style>{`
                .input-field {
                    width: 100%;
                    padding: 0.75rem;
                    border: 1px solid var(--color-border);
                    border-radius: var(--radius-md);
                    margin-top: 0.5rem;
                    box-sizing: border-box;
                }
                .exam-meta-grid {
                    display: grid;
                    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
                    gap: 1rem;
                }
                .step-2-header {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    gap: 1rem;
                    margin-bottom: 1.25rem;
                    flex-wrap: wrap;
                }
                .step-2-buttons {
                    display: flex;
                    gap: 0.75rem;
                    align-items: center;
                }
                .step-nav-footer {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    gap: 1rem;
                    margin-top: 2rem;
                    flex-wrap: wrap;
                }
                .questions-selection-list {
                    height: 400px;
                    max-height: 50vh;
                    overflow-y: auto;
                    border: 1px solid var(--color-border);
                    border-radius: var(--radius-lg);
                    background: rgba(255,255,255,0.5);
                    -webkit-overflow-scrolling: touch;
                }
                .question-item {
                    display: flex;
                    align-items: flex-start;
                    gap: 0.75rem;
                    padding: 1rem;
                    border-bottom: 1px solid var(--color-border);
                }
                .question-item:last-child {
                    border-bottom: none;
                }
                .text-danger { color: #ef4444; }
                .modal-overlay {
                    position: fixed;
                    top: 0; left: 0; right: 0; bottom: 0;
                    background: rgba(0,0,0,0.5);
                    display: flex; align-items: center; justify-content: center;
                    z-index: 1000; backdrop-filter: blur(4px);
                    padding: 1rem;
                }
                .modal-content {
                    width: 100%; max-width: 550px;
                    background: white; padding: 1.75rem;
                    border-radius: var(--radius-lg);
                    box-sizing: border-box;
                }
                .spin { animation: spin 1s linear infinite; }
                @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

                @media (max-width: 640px) {
                    .exam-meta-grid {
                        grid-template-columns: 1fr;
                    }
                    .step-2-header {
                        flex-direction: column;
                        align-items: stretch;
                        gap: 0.75rem;
                    }
                    .step-2-buttons {
                        width: 100%;
                        display: flex;
                        gap: 0.5rem;
                    }
                    .step-2-buttons > * {
                        flex: 1;
                    }
                    .step-nav-footer {
                        flex-direction: column-reverse;
                        width: 100%;
                    }
                    .step-nav-footer button {
                        width: 100%;
                    }
                    .modal-content {
                        padding: 1.25rem 1rem;
                    }
                    .doc-review-modal {
                        padding: 1rem 0.75rem !important;
                        max-height: 96vh !important;
                    }
                }
            `}</style>
        </div>
    );
};

export default CreateExam;
