import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { PlusCircle, Search, Edit, Trash2 } from 'lucide-react';

interface SecurityType {
    securityTypeID: number;
    name: string;
    isActive: boolean;
}

const SecurityTypeMaster: React.FC = () => {
    const [securityTypes, setSecurityTypes] = useState<SecurityType[]>([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [editingId, setEditingId] = useState<number | null>(null);
    const formContainerRef = useRef<HTMLDivElement>(null);
    const nameInputRef = useRef<HTMLInputElement>(null);

    const [formData, setFormData] = useState<Partial<SecurityType>>({
        name: '',
        isActive: true
    });

    useEffect(() => {
        fetchData();
    }, []);

    const fetchData = async () => {
        setLoading(true);
        try {
            const res = await axios.get('/api/SecurityTypes');
            setSecurityTypes(res.data);
        } catch (err) {
            console.error(err);
            setError('Failed to fetch security types');
        } finally {
            setLoading(false);
        }
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value, type, checked } = e.target;
        setFormData(prev => ({
            ...prev,
            [name]: type === 'checkbox' ? checked : value
        }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        try {
            if (editingId) {
                await axios.put(`/api/SecurityTypes/${editingId}`, { ...formData, securityTypeID: editingId });
            } else {
                await axios.post('/api/SecurityTypes', formData);
            }
            setFormData({ name: '', isActive: true });
            setEditingId(null);
            fetchData();
        } catch (err: any) {
            console.error(err);
            const errData = err.response?.data;
            setError(
                typeof errData === 'string'
                    ? errData
                    : errData?.title || errData?.message || 'तारण प्रकार जतन करताना त्रुटी आली.'
            );
        }
    };

    const handleEdit = (st: SecurityType) => {
        setEditingId(st.securityTypeID);
        setFormData({
            name: st.name,
            isActive: st.isActive
        });

        if (formContainerRef.current) {
            formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }

        setTimeout(() => {
            if (nameInputRef.current) {
                nameInputRef.current.focus();
                nameInputRef.current.select();
            }
        }, 120);
    };

    const handleDelete = async (id: number) => {
        if (window.confirm('Are you sure you want to delete this security type?')) {
            try {
                await axios.delete(`/api/SecurityTypes/${id}`);
                fetchData();
            } catch (err) {
                console.error(err);
                setError('Failed to delete security type.');
            }
        }
    };

    const filteredTypes = securityTypes.filter(st => 
        st.name?.toLowerCase().includes(searchTerm.toLowerCase())
    );

    return (
        <div className="cbs-page-canvas p-2 sm:p-3 max-w-6xl mx-auto min-h-screen font-sans pb-4">
            <div className="cbs-top-banner px-3.5 py-2.5 mb-3 flex justify-between items-center">
                <div>
                    <h1 className="text-sm font-bold text-[#4A1410] flex items-center gap-2">
                        <span>तारण प्रकार मास्टर</span>
                        <span className="text-[10px] font-semibold text-[#9A3412] font-mono">(Security Type Master)</span>
                    </h1>
                    <p className="text-[11px] text-[#7A5045] font-medium">कर्ज प्रकरणांसाठी तारण प्रकारांची नोंदणी व व्यवस्थापन</p>
                </div>
                <span className="bg-[#FDF4EF] text-[#7C2418] border border-amber-300/80 text-[10px] font-bold px-2.5 py-0.5 rounded-full font-mono">
                    {securityTypes.length} प्रकार
                </span>
            </div>

            {error && (
                <div className="bg-rose-50 border border-rose-300 text-rose-700 px-3 py-2 rounded-md mb-3 text-xs font-bold">
                    {error}
                </div>
            )}

            <div 
                ref={formContainerRef}
                className={`cbs-card p-3 transition-all duration-300 mb-3 ${
                    editingId ? 'border-[#9A3412] ring-2 ring-[#9A3412]/20 shadow-md' : ''
                }`}
            >
                <div className="flex justify-between items-center border-b border-amber-200/80 pb-1.5 mb-2.5">
                    <h2 className="text-xs font-bold text-[#7C2418] flex items-center gap-2">
                        <span>{editingId ? `✏️ तारण प्रकार सुधारा (संपादन मोड - आयडी: ${editingId})` : '➕ नवीन तारण प्रकार (New Security Type)'}</span>
                        {editingId && (
                            <span className="bg-amber-100 text-amber-900 text-[10px] font-extrabold px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                                संपादन चालू (Editing)
                            </span>
                        )}
                    </h2>
                    {editingId && (
                        <button 
                            type="button" 
                            onClick={() => {
                                setFormData({ name: '', isActive: true });
                                setEditingId(null);
                            }}
                            className="text-xs text-[#7A5045] hover:text-rose-600 font-semibold cursor-pointer"
                        >
                            ✕ संपादन रद्द करा (Cancel)
                        </button>
                    )}
                </div>
                <form onSubmit={handleSubmit} className="space-y-2.5">
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                        <div className="md:col-span-2">
                            <label className="block text-[11px] font-bold text-[#5A1A14] mb-0.5">तारण प्रकार (Security Type Name) *</label>
                            <input 
                                ref={nameInputRef}
                                type="text" 
                                name="name" 
                                value={formData.name} 
                                onChange={handleInputChange} 
                                required 
                                className={`w-full border px-2.5 py-1 rounded-md focus:outline-none focus:border-[#9A3412] text-xs bg-white text-[#4A1410] ${
                                    editingId ? 'border-[#9A3412] bg-amber-50/40 font-semibold' : 'border-amber-300/80'
                                }`} 
                            />
                        </div>
                        <div className="flex items-end pb-1">
                            <label className="flex items-center text-xs font-bold text-[#5A1A14] cursor-pointer">
                                <input type="checkbox" name="isActive" checked={formData.isActive || false} onChange={handleInputChange} 
                                    className="mr-2 accent-[#7C2418]" />
                                सक्रिय (Active)
                            </label>
                        </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-2 border-t border-amber-200/60">
                        {editingId && (
                            <button type="button" onClick={() => {
                                setFormData({ name: '', isActive: true });
                                setEditingId(null);
                            }} className="bg-[#FFFBF7] hover:bg-amber-100 text-[#5A1A14] border border-amber-300 px-4 py-1 rounded-md font-bold text-xs cursor-pointer">
                                रद्द करा (Cancel)
                            </button>
                        )}
                        <button type="submit" className="cbs-btn-primary px-5 py-1 rounded-md font-bold text-xs cursor-pointer">
                            {editingId ? 'अपडेट करा (Update)' : 'सेव्ह करा (Save)'}
                        </button>
                    </div>
                </form>
            </div>

            <div className="cbs-card p-2.5">
                <div className="flex justify-between items-center mb-2">
                    <div className="relative w-64">
                        <input type="text" placeholder="शोधा..." className="w-full border border-amber-300/80 px-2.5 py-1 pl-7 rounded-md text-xs focus:outline-none focus:border-[#9A3412] bg-white text-[#4A1410]" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
                        <Search className="w-3.5 h-3.5 text-[#9A3412] absolute left-2 top-1.5" />
                    </div>
                    <span className="text-[11px] font-bold text-[#7A5045]">एकूण: {filteredTypes.length}</span>
                </div>
                <div className="overflow-x-auto border border-amber-200/80 rounded-md">
                    <table className="cbs-list-table w-full text-left border-collapse">
                        <thead>
                            <tr>
                                <th className="text-center w-10 whitespace-nowrap">क्र.</th>
                                <th className="whitespace-nowrap">तारण प्रकार (Name)</th>
                                <th className="text-center w-24 whitespace-nowrap">स्थिती</th>
                                <th className="text-center w-24 whitespace-nowrap">कृती</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr><td colSpan={4} className="text-center py-4 text-[#8C6858]">Loading...</td></tr>
                            ) : filteredTypes.length === 0 ? (
                                <tr><td colSpan={4} className="text-center py-4 text-[#8C6858]">माहिती उपलब्ध नाही.</td></tr>
                            ) : (
                                filteredTypes.map((st, idx) => (
                                    <tr key={st.securityTypeID}>
                                        <td className="text-center font-mono text-[#7A5045] whitespace-nowrap">{idx + 1}</td>
                                        <td className="font-semibold text-[#4A1410] whitespace-nowrap">{st.name}</td>
                                        <td className="text-center whitespace-nowrap">
                                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${st.isActive ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-rose-100 text-rose-800 border border-rose-300'}`}>
                                                {st.isActive ? 'Active' : 'Inactive'}
                                            </span>
                                        </td>
                                        <td className="text-center whitespace-nowrap">
                                            <button onClick={() => handleEdit(st)} className="text-[#B44814] hover:text-[#5A1A14] mx-1 cursor-pointer" title="Edit">
                                                <Edit className="w-3.5 h-3.5 inline" />
                                            </button>
                                            <button onClick={() => handleDelete(st.securityTypeID)} className="text-rose-600 hover:text-rose-900 mx-1 cursor-pointer" title="Delete">
                                                <Trash2 className="w-3.5 h-3.5 inline" />
                                            </button>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
};

export default SecurityTypeMaster;
