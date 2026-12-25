import React, { useState, useEffect, useRef } from 'react';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';

interface Department {
  departmentID: number;
  departmentCode: string;
  departmentName: string;
  description?: string;
  status: boolean;
}

export default function DepartmentMaster() {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const formContainerRef = useRef<HTMLDivElement>(null);
  const departmentNameInputRef = useRef<HTMLInputElement>(null);
  const [formData, setFormData] = useState({
    departmentCode: '',
    departmentName: '',
    description: '',
    status: true
  });
  const [errorMsg, setErrorMsg] = useState('');
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);

  const API_URL = '/api/DepartmentMaster';

  useEffect(() => {
    fetchDepartments();
  }, []);

  const fetchDepartments = async () => {
    try {
      const response = await fetch(API_URL);
      if (response.ok) {
        const data = await response.json();
        setDepartments(data);
      }
    } catch (error) {
      console.error("Error fetching departments", error);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const target = e.target as HTMLInputElement;
    const value = target.type === 'checkbox' ? target.checked : target.value;
    setFormData({
      ...formData,
      [e.target.name]: value
    });
  };

  const handleEdit = (dept: Department) => {
    setEditingId(dept.departmentID);
    setFormData({
      departmentCode: dept.departmentCode,
      departmentName: dept.departmentName,
      description: dept.description || '',
      status: dept.status
    });
    setErrorMsg('');

    if (formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    setTimeout(() => {
      if (departmentNameInputRef.current) {
        departmentNameInputRef.current.focus();
        departmentNameInputRef.current.select();
      }
    }, 120);
  };

  const handleCancel = () => {
    setEditingId(null);
    setFormData({
      departmentCode: '',
      departmentName: '',
      description: '',
      status: true
    });
    setErrorMsg('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    try {
      const url = editingId ? `${API_URL}/${editingId}` : API_URL;
      const method = editingId ? 'PUT' : 'POST';
      
      const payload = editingId ? { departmentID: editingId, ...formData } : formData;

      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        const wasEdit = Boolean(editingId);
        setSaveSuccessModal({
          title: wasEdit ? 'विभाग अपडेट केला!' : 'नवीन विभाग जोडला!',
          subtitle: wasEdit ? 'विभाग यशस्वीरित्या अपडेट केला!' : 'विभाग यशस्वीरित्या जोडला!',
        });
        fetchDepartments();
        handleCancel();
      } else {
        const text = await response.text();
        setErrorMsg(text || "विभाग सेव्ह करताना काहीतरी चूक झाली.");
      }
    } catch (error) {
      console.error("Error saving department", error);
      setErrorMsg("विभाग सेव्ह करताना नेटवर्क एरर आला.");
    }
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm("तुम्हाला खात्री आहे की तुम्ही हा विभाग डिलीट करू इच्छिता?")) {
      return;
    }
    setErrorMsg('');

    try {
      const response = await fetch(`${API_URL}/${id}`, {
        method: 'DELETE'
      });

      if (response.ok) {
        setSaveSuccessModal({
          title: 'विभाग डिलीट केला!',
          subtitle: 'विभाग यशस्वीरित्या डिलीट केला!',
        });
        fetchDepartments();
      } else {
        const text = await response.text();
        setErrorMsg(text || "विभाग डिलीट करता आला नाही. हा विभाग वापरला जात असावा.");
      }
    } catch (error) {
      console.error("Error deleting department", error);
      setErrorMsg("विभाग डिलीट करताना एरर आला.");
    }
  };

  const filteredDepartments = departments.filter((d) =>
    d.departmentName.toLowerCase().includes(searchTerm.toLowerCase()) ||
    d.departmentCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (d.description && d.description.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const totalDepts = departments.length;
  const activeDeptsCount = departments.filter(d => d.status).length;
  const inactiveDeptsCount = totalDepts - activeDeptsCount;

  return (
    <div className="cbs-page-canvas p-2 sm:p-3 max-w-6xl mx-auto h-full flex flex-col text-[11px] font-sans overflow-y-auto">
      {/* Top Title Bar */}
      <div className="cbs-top-banner px-3.5 py-2.5 mb-3 flex justify-between items-center">
        <div>
          <h1 className="text-sm font-bold text-[#4A1410]">विभाग व्यवस्थापन <span className="text-[10px] font-semibold text-[#9A3412] font-mono">(Department Management)</span></h1>
          <p className="text-[11px] text-[#7A5045]">संस्थेच्या विभागांची माहिती व सक्रिय स्थिती व्यवस्थापन</p>
        </div>
        <span className="bg-[#FDF4EF] text-[#7C2418] border border-amber-300/80 text-[10px] font-bold px-2.5 py-0.5 rounded-full font-mono">
          {totalDepts} विभाग
        </span>
      </div>

      {/* Messages */}
      {errorMsg && (
        <div className="mb-2 p-2 bg-rose-50 text-rose-800 border border-rose-300 rounded-md text-[11px] font-bold flex justify-between items-center">
          <span>⚠️ {errorMsg}</span>
          <button onClick={() => setErrorMsg('')} className="text-rose-700 font-bold cursor-pointer">✕</button>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-3">
        <div className="cbs-card p-2.5">
          <div className="text-[10px] font-bold text-[#7A5045] uppercase">एकूण विभाग (Total Departments)</div>
          <div className="text-sm font-black text-[#4A1410] mt-0.5">{totalDepts}</div>
        </div>
        <div className="cbs-card p-2.5">
          <div className="text-[10px] font-bold text-[#7A5045] uppercase">सक्रिय विभाग (Active)</div>
          <div className="text-sm font-black text-emerald-700 mt-0.5">{activeDeptsCount}</div>
        </div>
        <div className="cbs-card p-2.5">
          <div className="text-[10px] font-bold text-[#7A5045] uppercase">निष्क्रिय विभाग (Inactive)</div>
          <div className="text-sm font-black text-rose-700 mt-0.5">{inactiveDeptsCount}</div>
        </div>
      </div>

      {/* Department Form Card */}
      <div 
        ref={formContainerRef}
        className={`cbs-card p-3 transition-all duration-300 mb-3 ${
          editingId ? 'border-[#9A3412] ring-2 ring-[#9A3412]/20 shadow-md' : ''
        }`}
      >
        <div className="text-[11px] font-bold text-primary border-b border-gray-200 pb-1 mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span>{editingId ? `✏️ विभाग माहिती सुधारणा करा (संपादन मोड - आयडी: ${editingId})` : "➕ नवीन विभाग जोडा"}</span>
            {editingId && (
              <span className="bg-amber-100 text-amber-800 text-[10px] font-extrabold px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                संपादन चालू (Editing)
              </span>
            )}
          </div>
          {editingId && (
            <button 
              type="button" 
              onClick={handleCancel}
              className="text-xs text-gray-500 hover:text-red-600 font-semibold cursor-pointer"
            >
              ✕ संपादन रद्द करा (Cancel)
            </button>
          )}
        </div>
        
        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-4 gap-2.5 items-end">
          <div>
            <label className="block text-[11px] font-semibold text-gray-700 mb-0.5">विभाग कोड (Department Code) *</label>
            <input 
              type="text" 
              name="departmentCode" 
              value={formData.departmentCode} 
              onChange={handleChange} 
              required 
              maxLength={20}
              placeholder="उदा. IT, HR, ACC" 
              className="w-full text-xs border border-gray-300 rounded-sm px-2 py-1 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary bg-white" 
            />
          </div>
          
          <div>
            <label className="block text-[11px] font-semibold text-gray-700 mb-0.5">विभागाचे नाव (Department Name) *</label>
            <input 
              ref={departmentNameInputRef}
              type="text" 
              name="departmentName" 
              value={formData.departmentName} 
              onChange={handleChange} 
              required 
              placeholder="उदा. माहिती तंत्रज्ञान विभाग" 
              className={`w-full text-xs border rounded-sm px-2 py-1 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary ${
                editingId ? 'border-primary bg-amber-50/40 font-semibold' : 'border-gray-300 bg-white'
              }`} 
            />
          </div>

          <div className="flex items-center space-x-2 py-1">
            <input 
              type="checkbox" 
              name="status" 
              checked={formData.status} 
              onChange={handleChange} 
              id="status" 
              className="h-3.5 w-3.5 text-primary border-gray-300 rounded-sm focus:ring-primary" 
            />
            <label htmlFor="status" className="text-[11px] font-semibold text-gray-700 cursor-pointer">सक्रिय (Active Department)</label>
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] font-semibold text-gray-700 mb-0.5">माहिती (Description)</label>
            <input 
              type="text" 
              name="description" 
              value={formData.description} 
              onChange={handleChange} 
              placeholder="विभागाची अतिरिक्त माहिती लिहा" 
              className="w-full text-xs border border-gray-300 rounded-sm px-2 py-1 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary bg-white" 
            />
          </div>

          <div className="flex space-x-2 justify-end">
            {editingId && (
              <button 
                type="button" 
                onClick={handleCancel}
                className="bg-gray-500 hover:bg-gray-600 text-white px-3 py-1 rounded-sm text-xs font-bold transition-colors shadow-2xs cursor-pointer"
              >
                रद्द करा
              </button>
            )}
            <button 
              type="submit" 
              className="bg-primary hover:bg-[#7C2418] text-white px-4 py-1 rounded-sm text-xs font-bold transition-colors shadow-2xs cursor-pointer"
            >
              {editingId ? "अपडेट करा" : "जतन करा"}
            </button>
          </div>
        </form>
      </div>

      {/* Department Table Card */}
      <div className="cbs-card p-3 flex-1 flex flex-col">
        <div className="flex justify-between items-center border-b border-amber-200/80 pb-1.5 mb-2">
          <div className="text-xs font-bold text-[#7C2418]">
            विभागांची यादी (Departments List - {filteredDepartments.length})
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-[#7A5045] font-bold">शोधा:</span>
            <input
              type="text"
              placeholder="विभाग कोड / नाव..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="px-2 py-0.5 text-[11px] border border-amber-300/80 rounded-md focus:outline-none focus:border-[#9A3412] bg-white text-[#4A1410]"
            />
          </div>
        </div>

        <div className="overflow-x-auto flex-1 border border-amber-200/80 rounded-md">
          <table className="cbs-list-table w-full border-collapse">
            <thead>
              <tr>
                <th className="text-center w-9 whitespace-nowrap">क्र.</th>
                <th className="text-left whitespace-nowrap">विभाग कोड</th>
                <th className="text-left whitespace-nowrap">विभागाचे नाव</th>
                <th className="text-left whitespace-nowrap">माहिती</th>
                <th className="text-center whitespace-nowrap">स्थिती</th>
                <th className="text-center whitespace-nowrap">कृती</th>
              </tr>
            </thead>
            <tbody>
              {filteredDepartments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-3 text-center text-[#8C6858] italic">कोणतेही विभाग उपलब्ध नाहीत.</td>
                </tr>
              ) : (
                filteredDepartments.map((d, idx) => (
                  <tr key={d.departmentID}>
                    <td className="text-center font-mono text-[#7A5045] whitespace-nowrap">{idx + 1}</td>
                    <td className="font-bold text-[#7C2418] font-mono whitespace-nowrap">{d.departmentCode}</td>
                    <td className="font-bold text-[#4A1410] whitespace-nowrap">{d.departmentName}</td>
                    <td className="text-[#5A1A14] whitespace-nowrap">{d.description || '-'}</td>
                    <td className="text-center whitespace-nowrap">
                      <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                        d.status ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-rose-100 text-rose-800 border border-rose-300'
                      }`}>
                        {d.status ? 'सक्रिय' : 'निष्क्रिय'}
                      </span>
                    </td>
                    <td className="text-center whitespace-nowrap">
                      <div className="inline-flex items-center justify-center gap-1">
                        <button 
                          onClick={() => handleEdit(d)}
                          className="px-1.5 py-0.5 bg-amber-50 text-amber-900 hover:bg-amber-100 border border-amber-300 rounded font-bold text-[10px] transition-colors cursor-pointer"
                        >
                          संपादन
                        </button>
                        <button 
                          onClick={() => handleDelete(d.departmentID)}
                          className="px-1.5 py-0.5 bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-300 rounded font-bold text-[10px] transition-colors cursor-pointer"
                        >
                          डिलीट
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <OpeningBalanceSaveSuccessModal
        data={saveSuccessModal}
        onClose={() => setSaveSuccessModal(null)}
      />
    </div>
  );
}

