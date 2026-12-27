
import React, { useState } from 'react';
import type { User } from '../types';
import Input from './common/Input';
import Button from './common/Button';
import { validateRequired, validateEmail, validatePasswordStrength } from '../utils/validation';
import { updateFirebaseUserProfile, updateFirebasePassword } from '../utils/firebaseAuth';

interface UserProfileProps {
    user: User;
    onUpdateProfile: (updatedUser: User) => void;
    onClose: () => void;
}

const UserProfile: React.FC<UserProfileProps> = ({ user, onUpdateProfile, onClose }) => {
    const [name, setName] = useState(user.name || '');
    const [email, setEmail] = useState(user.email);
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [isSaving, setIsSaving] = useState(false);
    
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);

    const handleSave = async () => {
        setError(null);
        setSuccess(null);

        const nameError = validateRequired(name);
        if (nameError) { setError("Name is required."); return; }
        
        const emailError = validateEmail(email);
        if (emailError) { setError(emailError); return; }

        if (newPassword) {
            if (!currentPassword) { setError("Please enter your current password."); return; }
            const passError = validatePasswordStrength(newPassword);
            if (passError) { setError(passError); return; }
            if (newPassword !== confirmPassword) { setError("Passwords do not match."); return; }
        }

        setIsSaving(true);
        try {
            const profileRes = await updateFirebaseUserProfile(name);
            if (!profileRes.success) {
                setError(profileRes.error || 'Could not update profile.');
                return;
            }

            if (newPassword) {
                const pwdRes = await updateFirebasePassword(currentPassword, newPassword);
                if (!pwdRes.success) {
                    setError(pwdRes.error || 'Could not update password.');
                    return;
                }
            }

            onUpdateProfile({ ...user, name: name.trim(), email, passwordHash: '' });
            setCurrentPassword('');
            setNewPassword('');
            setConfirmPassword('');
            setSuccess(newPassword ? "Profile and password updated!" : "Profile updated successfully!");
            setTimeout(() => {
                setSuccess(null);
                onClose();
            }, 1500);
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center gap-4 mb-6">
                <div className="w-16 h-16 rounded-full bg-accent/10 text-accent flex items-center justify-center text-2xl font-bold">
                    {name ? name.charAt(0).toUpperCase() : email.charAt(0).toUpperCase()}
                </div>
                <div>
                    <h2 className="text-xl font-bold text-slate-900 dark:text-white">Profile Settings</h2>
                    <p className="text-sm text-slate-500 dark:text-slate-400">Manage your account information</p>
                </div>
            </div>

            <div className="space-y-4">
                <Input label="Full Name" value={name} onChange={e => setName(e.target.value)} />
                <Input label="Email Address" value={email} onChange={e => setEmail(e.target.value)} disabled />
                
                <div className="pt-4 border-t border-slate-200 dark:border-slate-700">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Change Password</h3>
                    <div className="space-y-4">
                        <Input label="New Password" type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="Leave blank to keep current" autoComplete="new-password" />
                        {newPassword && (
                            <>
                                <Input label="Confirm New Password" type="password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} autoComplete="new-password" />
                                <Input label="Current Password" type="password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} placeholder="Required to confirm password change" autoComplete="current-password" />
                            </>
                        )}
                    </div>
                </div>
            </div>

            {error && <div className="p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-sm rounded-lg">{error}</div>}
            {success && <div className="p-3 bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400 text-sm rounded-lg">{success}</div>}

            <div className="flex justify-end gap-3 pt-2">
                <Button variant="secondary" onClick={onClose} disabled={isSaving}>Cancel</Button>
                <Button onClick={() => void handleSave()} disabled={isSaving}>{isSaving ? 'Saving...' : 'Save Changes'}</Button>
            </div>
        </div>
    );
};

export default UserProfile;
